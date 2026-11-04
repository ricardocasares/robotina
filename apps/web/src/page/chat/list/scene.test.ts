import { Array, Option, Record, pipe } from 'effect'
import {
  Command,
  type Locator,
  Mount,
  all,
  click,
  expect,
  expectAll,
  filter,
  first,
  given,
  keydown,
  nth,
  role,
  scene,
  selector,
  text,
  type as typeInto,
  withViewInputs,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, expect as expectValue, test } from 'vitest'

import {
  AnchorPopover,
  DetectMovementOrAnimationEnd,
  FocusButton,
  PortalPopoverBackdrop,
} from '@foldkit/ui/popover'
import { Animation, Popover } from '@robotina/ui'

import { FIXTURE_CLASSIFIERS } from '../../../classification/fixture'
import * as Chat from '../../../domain/chat'
import type { ChatFilter } from '../../../domain/chatFilter'
import { type ChatJid, decode, kindOf } from '../../../domain/chatJid'
import {
  type ChatMessage,
  type DeliveryStatus,
  MessageContent,
} from '../../../domain/chatMessage'
import {
  type Classifier,
  type ClassifierId,
  Kind,
  findById,
} from '../../../domain/classifier'
import { answerHue } from '../../../domain/classifierColor'
import { ofAnswer } from '../../../domain/classifierFilter'
import * as Contact from '../../../domain/contact'
import * as Directory from '../../../domain/directory'
import * as MessageSearch from '../../../domain/messageSearch'
import { listLabel } from '../../../domain/messageTime'
import { fromJid } from '../../../domain/phoneNumber'
import { Answer, type Verdict } from '../../../domain/verdict'
import { chatThreadHref } from '../../../route'
import {
  FocusSearch,
  Message,
  type Model,
  init,
  receiveResults,
  update,
  view,
} from './page'

const NOW = Date.UTC(2026, 5, 10, 12) / 1000

const MINUTE = 60

const HOUR = 3600

const DAY = 86_400

const jidOf = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

const ANA = jidOf('5491100000001@s.whatsapp.net')
const BEN = jidOf('5491100000002@s.whatsapp.net')
const CARLA_PHONE = jidOf('5491100000003@s.whatsapp.net')
const CARLA_LID = jidOf('987654321@lid')
const DESIGN = jidOf('120363000000000001@g.us')
const OLD_PROJECT = jidOf('120363000000000002@g.us')

type LastMessageFields = Readonly<{
  chatJid: ChatJid
  id: string
  secondsAgo: number
  isFromMe: boolean
  maybeSender: Option.Option<ChatJid>
  status: DeliveryStatus
  content: MessageContent
}>

const lastMessage = (fields: LastMessageFields): Chat.LastMessage => ({
  key: {
    remoteJid: fields.chatJid,
    fromMe: fields.isFromMe,
    id: fields.id,
  },
  timestamp: NOW - fields.secondsAgo,
  isFromMe: fields.isFromMe,
  maybeSender: fields.maybeSender,
  status: fields.status,
  content: fields.content,
})

const incoming = (
  chatJid: ChatJid,
  sender: ChatJid,
  secondsAgo: number,
  content: MessageContent,
): Chat.LastMessage =>
  lastMessage({
    chatJid,
    id: `${chatJid}-in`,
    secondsAgo,
    isFromMe: false,
    maybeSender: Option.some(sender),
    status: 'Delivered',
    content,
  })

const fromMe = (
  chatJid: ChatJid,
  secondsAgo: number,
  status: DeliveryStatus,
  content: MessageContent,
): Chat.LastMessage =>
  lastMessage({
    chatJid,
    id: `${chatJid}-out`,
    secondsAgo,
    isFromMe: true,
    maybeSender: Option.none(),
    status,
    content,
  })

const text_ = (value: string): MessageContent =>
  MessageContent.Text({ text: value })

type ChatFields = Readonly<{
  jid: ChatJid
  maybeName?: string
  unreadCount?: number
  isArchived?: boolean
  maybePinnedAt?: number
  mute?: Chat.Mute
  maybeLastMessage?: Chat.LastMessage
}>

const chatOf = (fields: ChatFields): Chat.Chat => ({
  jid: fields.jid,
  kind: kindOf(fields.jid),
  maybeName: Option.fromNullishOr(fields.maybeName),
  unreadCount: fields.unreadCount ?? 0,
  isArchived: fields.isArchived ?? false,
  maybePinnedAt: Option.fromNullishOr(fields.maybePinnedAt),
  mute: fields.mute ?? Chat.Mute.NotMuted(),
  isReadOnly: false,
  maybeLastMessage: Option.fromNullishOr(fields.maybeLastMessage),
  lastActivityAt: Option.match(Option.fromNullishOr(fields.maybeLastMessage), {
    onNone: () => 0,
    onSome: last => last.timestamp,
  }),
  isHistoryComplete: false,
})

type ContactFields = Readonly<{
  jid: ChatJid
  savedName?: string
  pushName?: string
}>

const contactOf = (fields: ContactFields): Contact.Contact => ({
  jid: fields.jid,
  maybeLid: Option.none(),
  maybePhoneNumber: fromJid(fields.jid),
  maybeSavedName: Option.fromNullishOr(fields.savedName),
  maybePushName: Option.fromNullishOr(fields.pushName),
  maybeVerifiedName: Option.none(),
})

const withChat = (
  directory: Directory.Directory,
  chat: Chat.Chat,
): Directory.Directory =>
  modifyFields(directory, {
    chats: chats => Record.set(chats, chat.jid, chat),
  })

const withContact = (
  directory: Directory.Directory,
  contact: Contact.Contact,
): Directory.Directory =>
  modifyFields(directory, {
    contacts: contacts => Record.set(contacts, contact.jid, contact),
  })

const withLidMapping = (
  directory: Directory.Directory,
  lid: ChatJid,
  phone: ChatJid,
): Directory.Directory =>
  modifyFields(directory, {
    lidToPn: lidToPn => Record.set(lidToPn, lid, phone),
  })

const ana = chatOf({
  jid: ANA,
  maybeLastMessage: fromMe(ANA, HOUR, 'Delivered', text_('Dinner at 8?')),
})

const ben = chatOf({
  jid: BEN,
  maybeLastMessage: incoming(
    BEN,
    BEN,
    DAY + 10 * MINUTE,
    text_('Are you free tomorrow?'),
  ),
})

const design = chatOf({
  jid: DESIGN,
  maybeName: 'Design review',
  unreadCount: 3,
  maybePinnedAt: NOW - 50_000,
  mute: Chat.Mute.Muted({ maybeUntil: Option.none() }),
  maybeLastMessage: incoming(
    DESIGN,
    ANA,
    30 * MINUTE,
    MessageContent.Image({
      maybeCaption: Option.some('Mocks'),
      maybeSize: Option.none(),
      maybeThumbnail: Option.none(),
    }),
  ),
})

const oldProject = chatOf({
  jid: OLD_PROJECT,
  maybeName: 'Old project',
  isArchived: true,
  maybeLastMessage: incoming(
    OLD_PROJECT,
    BEN,
    4 * DAY,
    text_('Wrapped up for good.'),
  ),
})

const carla = chatOf({
  jid: CARLA_LID,
  unreadCount: 1,
  maybeLastMessage: incoming(CARLA_LID, CARLA_LID, 10 * MINUTE, text_('Hola!')),
})

const directoryOf = (chats: ReadonlyArray<Chat.Chat>): Directory.Directory =>
  pipe(
    Array.reduce(chats, Directory.empty(), withChat),
    directory =>
      withContact(
        directory,
        contactOf({ jid: ANA, savedName: 'Ana Souza', pushName: 'ana' }),
      ),
    directory =>
      withContact(directory, contactOf({ jid: BEN, pushName: 'Ben Turner' })),
    directory =>
      withContact(
        directory,
        contactOf({ jid: CARLA_PHONE, savedName: 'Carla Gomez' }),
      ),
    directory => withLidMapping(directory, CARLA_LID, CARLA_PHONE),
  )

const fullDirectory = directoryOf([ana, ben, design, oldProject, carla])

const sceneView = withViewInputs(view, {
  directory: fullDirectory,
  maybeSelectedJid: Option.none(),
  maybeSelectedMessageId: Option.none(),
  nowSeconds: NOW,
  maybeSyncProgress: Option.none(),
  classifiers: [],
})

/** The list once the chat area has handed it what the search found. */
const withHits = (
  model: Model,
  hits: ReadonlyArray<MessageSearch.Hit>,
  total: number = hits.length,
): Model => receiveResults(model, MessageSearch.Results.Found({ hits, total }))

const foundNothing = withHits(init(), [])

type HitFields = Readonly<{
  chatJid: ChatJid
  id: string
  secondsAgo: number
  content: MessageContent
  isFromMe?: boolean
  maybeSender?: Option.Option<ChatJid>
  maybePushName?: Option.Option<string>
  verdicts?: ReadonlyArray<Verdict>
}>

const hitOf = (fields: HitFields): MessageSearch.Hit => {
  const message: ChatMessage = {
    key: {
      remoteJid: fields.chatJid,
      fromMe: fields.isFromMe ?? false,
      id: fields.id,
    },
    chatJid: fields.chatJid,
    timestamp: NOW - fields.secondsAgo,
    isFromMe: fields.isFromMe ?? false,
    maybeSender:
      fields.maybeSender ??
      (fields.isFromMe === true ? Option.none() : Option.some(fields.chatJid)),
    maybePushName: fields.maybePushName ?? Option.none(),
    status: 'Delivered',
    content: fields.content,
  }

  return { message, verdicts: fields.verdicts ?? [] }
}

const withFilter = (filterName: ChatFilter) =>
  modifyFields(init(), { filter: () => filterName })

const rowOf = (name: string): Locator =>
  first(filter(all.role('listitem'), { has: text(name) }))

const linkOf = (name: string): Locator => within(rowOf(name), role('link'))

const inRow = (name: string, locator: Locator): Locator =>
  within(rowOf(name), locator)

const titleAt = (index: number): Locator =>
  within(nth(all.role('listitem'), index), selector('[data-slot="item-title"]'))

const rows = all.role('listitem')

const searchField = role('searchbox', { name: 'Search chats' })

const clearSearchIcon = role('button', { name: 'Clear the search' })

const clearSearchLink = role('button', { name: 'Clear search' })

const chip = (name: string): Locator => role('button', { name })

describe('the rows', () => {
  test('are one per chat the inbox shows, in recency order with the pinned chat on top', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expectAll(rows).toHaveCount(4),
      expect(titleAt(0)).toHaveText('Design review'),
      expect(titleAt(1)).toHaveText('Carla Gomez'),
      expect(titleAt(2)).toHaveText('Ana Souza'),
      expect(titleAt(3)).toHaveText('Ben Turner'),
      expect(text('Old project')).toBeAbsent(),
    )
  })

  test('are named after the saved contact, the push name, the group subject and the contact behind a LID', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(text('Ana Souza')).toExist(),
      expect(text('ana')).toBeAbsent(),
      expect(text('Ben Turner')).toExist(),
      expect(text('Design review')).toExist(),
      expect(text('Carla Gomez')).toExist(),
      expect(text('987654321')).toBeAbsent(),
    )
  })

  test('show the user part for a LID that no contact is known for', () => {
    scene(
      {
        update,
        view: sceneView({ directory: directoryOf([carla]) }),
      },
      given(init()),
      expect(text('Carla Gomez')).toExist(),
    )

    scene(
      {
        update,
        view: sceneView({
          directory: withChat(Directory.empty(), carla),
        }),
      },
      given(init()),
      expect(text('987654321')).toExist(),
    )
  })

  test('are links to the chat, whose address carries its JID', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(linkOf('Ana Souza')).toHaveAttr('href', chatThreadHref(ANA)),
      expect(linkOf('Design review')).toHaveAttr(
        'href',
        chatThreadHref(DESIGN),
      ),
      expect(linkOf('Carla Gomez')).toHaveAttr(
        'href',
        chatThreadHref(CARLA_LID),
      ),
    )
  })

  test('mark the open chat as the current page, and no other', () => {
    scene(
      {
        update,
        view: sceneView({ maybeSelectedJid: Option.some(ANA) }),
      },
      given(init()),
      expect(linkOf('Ana Souza')).toHaveAttr('aria-current', 'page'),
      expect(linkOf('Ana Souza')).toHaveAttr('data-selected', ''),
      expect(linkOf('Ana Souza')).toHaveClass('data-selected:bg-muted'),
      expect(linkOf('Ben Turner')).not.toHaveAttr('aria-current'),
      expect(linkOf('Ben Turner')).not.toHaveAttr('data-selected'),
      expectAll(all.selector('[aria-current="page"]')).toHaveCount(1),
    )
  })

  test('mark no chat as current while none is open', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expectAll(all.selector('[aria-current]')).toHaveCount(0),
    )
  })

  test('still render before the clock has ticked', () => {
    scene(
      { update, view: sceneView({ nowSeconds: 0 }) },
      given(init()),
      expectAll(rows).toHaveCount(4),
    )
  })

  test('hold the initials of the name, or an icon for a group', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(
        inRow('Ana Souza', selector('[data-slot="avatar-fallback"]')),
      ).toHaveText('AS'),
      expect(
        inRow('Ben Turner', selector('[data-slot="avatar-fallback"]')),
      ).toHaveText('BT'),
      expect(
        inRow('Design review', selector('[data-slot="avatar-fallback"]')),
      ).toHaveAttr('aria-label', 'Design review'),
      expect(
        inRow('Design review', selector('[data-slot="avatar-fallback"] svg')),
      ).toExist(),
      expect(
        inRow('Ana Souza', selector('[data-slot="avatar-fallback"] svg')),
      ).toBeAbsent(),
    )
  })

  test('show a person icon when the name has no letters to take initials from', () => {
    scene(
      {
        update,
        view: sceneView({
          directory: withChat(
            Directory.empty(),
            chatOf({ jid: jidOf('5491100000009@s.whatsapp.net') }),
          ),
        }),
      },
      given(init()),
      expect(text('+5491100000009')).toExist(),
      expect(
        within(nth(rows, 0), selector('[data-slot="avatar-fallback"] svg')),
      ).toExist(),
    )
  })
})

describe('the header', () => {
  test('says Chats and counts the rows that are shown', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(role('heading', { name: 'Chats' })).toExist(),
      expect(text('4')).toExist(),
      click(chip('Unread')),
      expect(text('2')).toExist(),
      expect(text('4')).toBeAbsent(),
    )
  })
})

describe('the unread badge', () => {
  test('counts the unread messages and names them for a screen reader', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(inRow('Carla Gomez', selector('[data-slot="badge"]'))).toHaveText(
        '1 unread',
      ),
      expect(
        inRow('Design review', selector('[data-slot="badge"]')),
      ).toHaveText('3 unread'),
      expect(inRow('Ana Souza', selector('[data-slot="badge"]'))).toBeAbsent(),
    )
  })

  test('is the primary badge, and the secondary one while the chat is muted', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(inRow('Carla Gomez', selector('[data-slot="badge"]'))).toHaveAttr(
        'data-variant',
        'default',
      ),
      expect(
        inRow('Design review', selector('[data-slot="badge"]')),
      ).toHaveAttr('data-variant', 'secondary'),
    )
  })

  test('treats a mute that has run out as no mute', () => {
    const expiredMute = withChat(
      fullDirectory,
      modifyFields(design, {
        mute: () => Chat.Mute.Muted({ maybeUntil: Option.some(NOW - 10) }),
      }),
    )

    scene(
      { update, view: sceneView({ directory: expiredMute }) },
      given(init()),
      expect(
        inRow('Design review', selector('[data-slot="badge"]')),
      ).toHaveAttr('data-variant', 'default'),
      expect(inRow('Design review', text('Muted'))).toBeAbsent(),
    )

    const activeMute = withChat(
      fullDirectory,
      modifyFields(design, {
        mute: () => Chat.Mute.Muted({ maybeUntil: Option.some(NOW + HOUR) }),
      }),
    )

    scene(
      { update, view: sceneView({ directory: activeMute }) },
      given(init()),
      expect(
        inRow('Design review', selector('[data-slot="badge"]')),
      ).toHaveAttr('data-variant', 'secondary'),
      expect(inRow('Design review', text('Muted'))).toExist(),
    )
  })

  test('makes the name bold and the time green while there is something unread', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(
        inRow('Carla Gomez', selector('[data-slot="item-title"]')),
      ).toHaveClass('font-semibold'),
      expect(
        inRow('Ana Souza', selector('[data-slot="item-title"]')),
      ).not.toHaveClass('font-semibold'),
      expect(
        inRow('Carla Gomez', text(listLabel(NOW - 10 * MINUTE, NOW))),
      ).toHaveClass('text-brand'),
      expect(inRow('Ana Souza', text(listLabel(NOW - HOUR, NOW)))).toHaveClass(
        'text-muted-foreground',
      ),
    )
  })
})

describe('the pin and the mute', () => {
  test('are shown for a chat that is pinned or muted, named for a screen reader', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(inRow('Design review', text('Pinned'))).toExist(),
      expect(inRow('Design review', text('Muted'))).toExist(),
      expect(inRow('Ana Souza', text('Pinned'))).toBeAbsent(),
      expect(inRow('Ana Souza', text('Muted'))).toBeAbsent(),
      expect(inRow('Carla Gomez', text('Muted'))).toBeAbsent(),
    )
  })
})

describe('the preview', () => {
  test('starts with You: for a message from me, after the delivery ticks', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(inRow('Ana Souza', text('You: Dinner at 8?'))).toExist(),
      expect(inRow('Ana Souza', text('Delivered'))).toExist(),
      expect(inRow('Ben Turner', text('Are you free tomorrow?'))).toExist(),
      expect(inRow('Ben Turner', text('Delivered'))).toBeAbsent(),
      expect(
        inRow('Ben Turner', text('You: Are you free tomorrow?')),
      ).toBeAbsent(),
    )
  })

  test.each<readonly [DeliveryStatus, string, string]>([
    ['Pending', 'Sending', 'svg:not(.text-brand):not(.text-destructive)'],
    ['Sent', 'Sent', 'svg:not(.text-brand):not(.text-destructive)'],
    ['Delivered', 'Delivered', 'svg:not(.text-brand):not(.text-destructive)'],
    ['Read', 'Read', 'svg.text-brand'],
    ['Played', 'Played', 'svg.text-brand'],
    ['Error', 'Not sent', 'svg.text-destructive'],
  ])('ticks a message that is %s with the word %s', (status, word, icon) => {
    const sent = withChat(
      fullDirectory,
      modifyFields(ana, {
        maybeLastMessage: () =>
          Option.some(fromMe(ANA, HOUR, status, text_('Dinner at 8?'))),
      }),
    )

    scene(
      { update, view: sceneView({ directory: sent }) },
      given(init()),
      expect(inRow('Ana Souza', text(word))).toExist(),
      expect(inRow('Ana Souza', text(word))).toHaveClass('sr-only'),
      expect(
        inRow('Ana Souza', selector(`[data-slot="item-description"] ${icon}`)),
      ).toExist(),
      expect(inRow('Ana Souza', text('You: Dinner at 8?'))).toExist(),
    )
  })

  test('names the sender of a message in a group', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(
        inRow('Design review', text('Ana Souza: Photo · Mocks')),
      ).toExist(),
      expect(inRow('Design review', text('Delivered'))).toBeAbsent(),
    )
  })

  test('names a sender that has no contact by the number', () => {
    const stranger = jidOf('5491100000077@s.whatsapp.net')
    const strangerSpoke = withChat(
      fullDirectory,
      modifyFields(design, {
        maybeLastMessage: () =>
          Option.some(incoming(DESIGN, stranger, MINUTE, text_('Hello all'))),
      }),
    )

    scene(
      { update, view: sceneView({ directory: strangerSpoke }) },
      given(init()),
      expect(
        inRow('Design review', text('+5491100000077: Hello all')),
      ).toExist(),
    )
  })

  test('says so while a chat has no messages', () => {
    const quiet = withChat(
      fullDirectory,
      modifyFields(ben, { maybeLastMessage: () => Option.none() }),
    )

    scene(
      { update, view: sceneView({ directory: quiet }) },
      given(init()),
      expect(inRow('Ben Turner', text('No messages yet'))).toExist(),
      expect(inRow('Ben Turner', text('Yesterday'))).toBeAbsent(),
    )
  })

  test('describes media and deleted messages in words', () => {
    const deleted = withChat(
      fullDirectory,
      modifyFields(ben, {
        maybeLastMessage: () =>
          Option.some(incoming(BEN, BEN, MINUTE, MessageContent.Deleted())),
      }),
    )

    scene(
      { update, view: sceneView({ directory: deleted }) },
      given(init()),
      expect(inRow('Ben Turner', text('This message was deleted'))).toExist(),
    )
  })
})

describe('the time', () => {
  test('is the clock today, Yesterday the day after, from the last message', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(inRow('Ana Souza', text(listLabel(NOW - HOUR, NOW)))).toExist(),
      expect(inRow('Ben Turner', text('Yesterday'))).toExist(),
      expect(
        inRow('Carla Gomez', text(listLabel(NOW - 10 * MINUTE, NOW))),
      ).toExist(),
    )
  })
})

describe('the search', () => {
  test('is a labelled search field with a placeholder and no clear button while empty', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(searchField).toExist(),
      expect(searchField).toHaveAttr('type', 'search'),
      expect(searchField).toHaveAttr('placeholder', 'Search chats'),
      expect(searchField).toHaveId('chat-list-search'),
      expect(clearSearchIcon).toBeAbsent(),
    )
  })

  test('keeps the chats whose name contains what was typed', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      typeInto(searchField, 'ana'),
      expect(searchField).toHaveValue('ana'),
      expectAll(rows).toHaveCount(1),
      expect(titleAt(0)).toHaveText('Ana Souza'),
      typeInto(searchField, 'GOMEZ'),
      expectAll(rows).toHaveCount(1),
      expect(titleAt(0)).toHaveText('Carla Gomez'),
    )
  })

  test('ignores the spaces around the query', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      typeInto(searchField, '  ben  '),
      expectAll(rows).toHaveCount(1),
      expect(titleAt(0)).toHaveText('Ben Turner'),
    )
  })

  test('leaves the words of the messages to what the stores found, the last message included', () => {
    scene(
      { update, view: sceneView() },
      given(foundNothing),
      typeInto(searchField, 'dinner'),
      expectAll(rows).toHaveCount(0),
      expect(text('No matches')).toExist(),
    )
  })

  test('does not name the archived chats', () => {
    scene(
      { update, view: sceneView() },
      given(foundNothing),
      typeInto(searchField, 'old project'),
      expectAll(rows).toHaveCount(0),
      expect(text('No matches')).toExist(),
    )
  })

  test('offers a clear button while there is a query, which empties the field and returns the focus to it', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      typeInto(searchField, 'ana'),
      expect(clearSearchIcon).toExist(),
      expectAll(rows).toHaveCount(1),
      click(clearSearchIcon),
      Command.resolve(FocusSearch, Message.CompletedFocusSearch()),
      expect(searchField).toHaveValue(''),
      expect(clearSearchIcon).toBeAbsent(),
      expectAll(rows).toHaveCount(4),
    )
  })
})

describe('the filter chips', () => {
  test('are a labelled group of four buttons with All pressed', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(role('group', { name: 'Filter chats' })).toExist(),
      expect(role('button', { name: 'All', pressed: true })).toExist(),
      expect(role('button', { name: 'Unread', pressed: false })).toExist(),
      expect(role('button', { name: 'Groups', pressed: false })).toExist(),
      expect(role('button', { name: 'Archived', pressed: false })).toExist(),
    )
  })

  test('Unread keeps the chats with unread messages', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      click(chip('Unread')),
      expect(role('button', { name: 'Unread', pressed: true })).toExist(),
      expect(role('button', { name: 'All', pressed: false })).toExist(),
      expectAll(rows).toHaveCount(2),
      expect(titleAt(0)).toHaveText('Design review'),
      expect(titleAt(1)).toHaveText('Carla Gomez'),
    )
  })

  test('Groups keeps the groups', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      click(chip('Groups')),
      expectAll(rows).toHaveCount(1),
      expect(titleAt(0)).toHaveText('Design review'),
    )
  })

  test('Archived shows what the inbox hides, and All hides it again', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      click(chip('Archived')),
      expectAll(rows).toHaveCount(1),
      expect(titleAt(0)).toHaveText('Old project'),
      expect(text('Ana Souza')).toBeAbsent(),
      click(chip('All')),
      expectAll(rows).toHaveCount(4),
      expect(text('Old project')).toBeAbsent(),
    )
  })

  test('keep the filter when the pressed chip is pressed again', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      click(chip('Unread')),
      click(chip('Unread')),
      expect(role('button', { name: 'Unread', pressed: true })).toExist(),
      expectAll(rows).toHaveCount(2),
    )
  })

  test('combine with the search', () => {
    scene(
      { update, view: sceneView() },
      given(withHits(withFilter('Unread'), [])),
      typeInto(searchField, 'carla'),
      expectAll(rows).toHaveCount(1),
      expect(titleAt(0)).toHaveText('Carla Gomez'),
      typeInto(searchField, 'ana'),
      expectAll(rows).toHaveCount(0),
      expect(text('No matches')).toExist(),
    )
  })
})

describe('the sync progress', () => {
  test('shows how far the initial sync is while it runs', () => {
    scene(
      {
        update,
        view: sceneView({ maybeSyncProgress: Option.some(42) }),
      },
      given(init()),
      expect(role('progressbar', { name: 'Syncing your chats' })).toHaveAttr(
        'aria-valuenow',
        '42',
      ),
      expect(role('progressbar', { name: 'Syncing your chats' })).toHaveAttr(
        'aria-valuemax',
        '100',
      ),
      expect(text('Syncing your chats')).toExist(),
      expect(text('42%')).toExist(),
      expectAll(rows).toHaveCount(4),
    )
  })

  test('is absent once the sync is done', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(role('progressbar')).toBeAbsent(),
      expect(text('Syncing your chats')).toBeAbsent(),
    )
  })
})

describe('the empty states', () => {
  const emptyView = sceneView({ directory: Directory.empty() })

  test('say that the chats will appear while the directory is empty', () => {
    scene(
      { update, view: emptyView },
      given(init()),
      expect(text('Your chats will appear here')).toExist(),
      expect(role('list', { name: 'Chats' })).toBeAbsent(),
      expect(text('No chats match')).toBeAbsent(),
      expect(searchField).toExist(),
      expect(role('button', { name: 'Unread' })).toExist(),
    )
  })

  test('keep saying so for a query, since there is nothing to match', () => {
    scene(
      { update, view: emptyView },
      given(init()),
      typeInto(searchField, 'ana'),
      expect(text('Your chats will appear here')).toExist(),
      expect(text('No matches')).toBeAbsent(),
      expect(role('status', { name: 'Searching' })).toBeAbsent(),
    )
  })

  test('sit under the sync progress while the first chunk has not come yet', () => {
    scene(
      {
        update,
        view: sceneView({
          directory: Directory.empty(),
          maybeSyncProgress: Option.some(0),
        }),
      },
      given(init()),
      expect(role('progressbar', { name: 'Syncing your chats' })).toExist(),
      expect(text('Your chats will appear here')).toExist(),
    )
  })

  test('say that no chat matches a filter, without offering to clear a search that is empty', () => {
    scene(
      {
        update,
        view: sceneView({ directory: directoryOf([ana, ben]) }),
      },
      given(init()),
      click(chip('Unread')),
      expect(text('No chats match')).toExist(),
      expect(clearSearchLink).toBeAbsent(),
      expect(text('Your chats will appear here')).toBeAbsent(),
      expect(role('list', { name: 'Chats' })).toBeAbsent(),
      click(chip('Archived')),
      expect(text('No chats match')).toExist(),
      click(chip('All')),
      expectAll(rows).toHaveCount(2),
    )
  })

  test('say that no chat matches a query, and offer to clear it', () => {
    scene(
      { update, view: sceneView() },
      given(foundNothing),
      typeInto(searchField, 'zzz'),
      expect(text('No matches')).toExist(),
      expect(clearSearchLink).toExist(),
      click(clearSearchLink),
      Command.resolve(FocusSearch, Message.CompletedFocusSearch()),
      expect(searchField).toHaveValue(''),
      expect(text('No matches')).toBeAbsent(),
      expectAll(rows).toHaveCount(4),
    )
  })
})

const verdictOf = (
  chatJid: ChatJid,
  id: string,
  classifierId: ClassifierId,
  answer: Answer,
): Verdict => ({
  chatJid,
  messageId: `them-${id}`,
  timestamp: NOW - HOUR,
  classifierId,
  version: 1,
  modelId: 'test-model',
  answer,
  decidedAt: NOW,
})

const choice = (label: string, confidence: number): Answer =>
  Answer.Choice({
    label,
    probabilities: { [label]: confidence },
    confidence,
  })

const ventasOfAna = hitOf({
  chatJid: ANA,
  id: 'ana-1',
  secondsAgo: HOUR,
  content: text_('Quiero comprar diez'),
  verdicts: [verdictOf(ANA, 'ana-1', 'area', choice('ventas', 0.8))],
})

const ventasOfCarla = hitOf({
  chatJid: CARLA_LID,
  id: 'carla-1',
  secondsAgo: DAY,
  content: text_('Cuanto sale?'),
  verdicts: [
    verdictOf(CARLA_LID, 'carla-1', 'area', choice('ventas', 0.5)),
    verdictOf(
      CARLA_LID,
      'carla-1',
      'urgent',
      Answer.YesNo({ probability: 0.9 }),
    ),
  ],
})

const classifierView = sceneView({ classifiers: FIXTURE_CLASSIFIERS })

const classifierBar = role('group', { name: 'Filter by classifier' })

const areaMenuButton = role('button', { name: 'Área' })

const urgentToggle = role('button', { name: 'Urgente' })

const answerRow = (name: string) => role('button', { name })

const acknowledgeAnchor = Mount.resolve(
  AnchorPopover,
  Popover.Message.CompletedAnchorPopover(),
)

const acknowledgeBackdrop = Mount.resolve(
  PortalPopoverBackdrop,
  Popover.Message.CompletedPortalPopoverBackdrop(),
)

const settledOpening = Command.resolveAll(
  [
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation: 1 }),
  ],
  [
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation: 1 }),
  ],
)

const settledClosing = Command.resolveAll(
  [FocusButton, Popover.Message.CompletedFocusButton()],
  [
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation: 2 }),
  ],
  [
    DetectMovementOrAnimationEnd,
    Popover.Message.GotAnimationMessage({
      message: Animation.Message.EndedAnimation({ generation: 2 }),
    }),
  ],
)

const openedPanel = [
  settledOpening,
  acknowledgeAnchor,
  acknowledgeBackdrop,
] as const

// NOTE: `Mount.expectEnded` consumes its matchers, so each scene needs its own step.
const closedPanel = () =>
  [
    settledClosing,
    Mount.expectEnded(AnchorPopover, PortalPopoverBackdrop),
  ] as const

const classifierOf = (id: ClassifierId): Classifier =>
  Option.getOrThrow(findById(FIXTURE_CLASSIFIERS, id))

const filtered = (id: ClassifierId, answer: string) =>
  modifyFields(init(), {
    classifierFilters: () => [ofAnswer(id, answer)],
  })

const sureOf = (
  id: ClassifierId,
  maybeAnswer: Option.Option<string>,
  minConfidence: number,
) =>
  modifyFields(init(), {
    classifierFilters: () => [{ classifierId: id, maybeAnswer, minConfidence }],
  })

const area = classifierOf('area')

const answerHueOf = (label: string): number => answerHue(area, label)

describe('the classifier bar', () => {
  test('is absent while there are no classifiers', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(classifierBar).toBeAbsent(),
    )
  })

  test('has a button for each classifier, by name, and every chat while nothing is on', () => {
    scene(
      { update, view: classifierView },
      given(init()),
      expect(classifierBar).toExist(),
      expectAll(all.role('button', { name: 'Área' })).toHaveCount(1),
      expect(role('button', { name: 'Necesita persona' })).toExist(),
      expect(urgentToggle).toExist(),
      expect(within(classifierBar, role('button'))).toHaveText('Área'),
      expectAll(rows).toHaveCount(4),
      expect(text('Verdict')).toBeAbsent(),
    )
  })

  test('shares one row with the filter chips, which scrolls sideways instead of wrapping', () => {
    const row = first(
      filter(all.selector('.overflow-x-auto'), {
        has: role('group', { name: 'Filter chats' }),
      }),
    )

    scene(
      { update, view: classifierView },
      given(init()),
      expect(within(row, classifierBar)).toExist(),
      expect(row).toHaveClass('flex'),
      expect(row).not.toHaveClass('flex-wrap'),
    )
  })

  test('spaces its buttons like the chips and draws them alike, off and on', () => {
    const row = first(
      filter(all.selector('.overflow-x-auto'), {
        has: role('group', { name: 'Filter chats' }),
      }),
    )
    const chip = role('button', { name: 'Archived' })
    const ventasButton = role('button', { name: 'Área: ventas' })

    scene(
      { update, view: classifierView },
      given(filtered('area', 'ventas')),
      expect(row).toHaveClass('gap-1'),
      expect(classifierBar).toHaveClass('gap-1'),
      expect(role('group', { name: 'Filter chats' })).toHaveClass('gap-1'),
      expect(chip).toHaveClass('border-input'),
      expect(chip).toHaveClass('bg-transparent'),
      expect(chip).toHaveClass('text-[0.625rem]'),
      expect(chip).toHaveClass('rounded-[min(var(--radius-md),8px)]'),
      expect(urgentToggle).toHaveClass('border-input'),
      expect(urgentToggle).toHaveClass('bg-transparent'),
      expect(urgentToggle).toHaveClass('dark:bg-transparent'),
      expect(urgentToggle).toHaveClass('text-[0.625rem]'),
      expect(urgentToggle).toHaveClass('rounded-[min(var(--radius-md),8px)]'),
      expect(ventasButton).toHaveClass('text-[0.625rem]'),
      expect(ventasButton).toHaveClass('rounded-[min(var(--radius-md),8px)]'),
      expect(ventasButton).toHaveClass('bg-tint-soft'),
    )
  })
})

describe('the panel of a list or a scale', () => {
  test('opens from a button named after the classifier, with its answers under its name', () => {
    const answers = role('group', { name: 'Área' })

    scene(
      { update, view: classifierView },
      given(init()),
      expect(areaMenuButton).toHaveAttr('aria-expanded', 'false'),
      expect(areaMenuButton).toHaveClass('border-input'),
      click(areaMenuButton),
      ...openedPanel,
      expect(within(answers, answerRow('contabilidad'))).toExist(),
      expect(within(answers, answerRow('soporte'))).toExist(),
      expect(within(answers, answerRow('ventas'))).toExist(),
      expect(answerRow('Clear')).toBeAbsent(),
    )
  })

  test('holds a slider for how sure the classifier has to be, after a separator', () => {
    const confidence = role('group', { name: 'Confidence' })

    scene(
      { update, view: classifierView },
      given(init()),
      click(areaMenuButton),
      ...openedPanel,
      expect(role('separator')).toExist(),
      expect(within(confidence, text('Any'))).toExist(),
      expect(role('slider', { name: 'Confidence' })).toHaveAttr(
        'aria-valuenow',
        '0',
      ),
    )
  })

  test('moving the slider stays in the panel, says how sure and shows the messages found', () => {
    const confidence = role('group', { name: 'Confidence' })
    const slider = role('slider', { name: 'Confidence' })

    scene(
      { update, view: classifierView },
      given(withHits(init(), [ventasOfAna])),
      click(areaMenuButton),
      ...openedPanel,
      keydown(slider, 'ArrowRight'),
      expect(slider).toHaveAttr('aria-valuenow', '0.01'),
      expect(slider).toHaveAttr('aria-valuetext', 'At least 1%'),
      expect(within(confidence, text('≥ 1%'))).toExist(),
      expect(role('button', { name: 'Área, at least 1%' })).toHaveText(
        'Área ≥ 1%',
      ),
      expect(answerRow('Clear')).toExist(),
      expectAll(rows).toHaveCount(1),
      expect(inRow('Ana Souza', text('Área: ventas 80%'))).toExist(),
    )
  })

  test('says the answer and how sure on the button, in the colour of the answer', () => {
    const button = role('button', { name: 'Área: ventas, at least 80%' })

    scene(
      { update, view: classifierView },
      given(sureOf('area', Option.some('ventas'), 0.8)),
      expect(button).toHaveText('ventas ≥ 80%'),
      expect(button).toHaveClass('bg-tint-soft'),
      expect(
        first(filter(all.selector('[data-tint]'), { has: button })),
      ).toHaveStyle('--tint-hue', `${answerHueOf('ventas')}`),
      click(button),
      ...openedPanel,
      expect(role('slider', { name: 'Confidence' })).toHaveAttr(
        'aria-valuenow',
        '0.8',
      ),
    )
  })

  test('colours a filter by confidence alone with the classifier', () => {
    const button = role('button', { name: 'Área, at least 80%' })

    scene(
      { update, view: classifierView },
      given(sureOf('area', Option.none(), 0.8)),
      expect(button).toHaveClass('bg-tint-soft'),
      expect(
        first(filter(all.selector('[data-tint]'), { has: button })),
      ).toHaveStyle('--tint-hue', `${area.hue}`),
    )
  })

  test('shows each answer with its colour', () => {
    scene(
      { update, view: classifierView },
      given(init()),
      click(areaMenuButton),
      ...openedPanel,
      expect(
        within(answerRow('ventas'), selector('[data-slot="tint-dot"]')),
      ).toHaveStyle('--tint-hue', `${answerHueOf('ventas')}`),
      expect(
        within(answerRow('soporte'), selector('[data-slot="tint-dot"]')),
      ).toHaveStyle('--tint-hue', `${answerHueOf('soporte')}`),
    )

    expectValue(answerHueOf('soporte')).not.toBe(answerHueOf('ventas'))
  })

  test('lists the levels of a scale, each on its own', () => {
    const priority: Classifier = {
      ...area,
      id: 'priority',
      name: 'Prioridad',
      kind: Kind.Score({
        levels: [
          { label: 'baja', maybeDescription: Option.none() },
          { label: 'media', maybeDescription: Option.none() },
          { label: 'alta', maybeDescription: Option.none() },
        ],
      }),
    }

    scene(
      { update, view: sceneView({ classifiers: [priority] }) },
      given(init()),
      click(role('button', { name: 'Prioridad' })),
      ...openedPanel,
      expect(answerRow('baja')).toExist(),
      expect(answerRow('media')).toExist(),
      expect(answerRow('alta')).toExist(),
    )
  })

  test('clicking an answer turns the button into it, in its colour, and shows the messages found', () => {
    const ventasButton = role('button', { name: 'Área: ventas' })

    scene(
      { update, view: classifierView },
      given(withHits(init(), [ventasOfAna, ventasOfCarla])),
      click(areaMenuButton),
      ...openedPanel,
      click(answerRow('ventas')),
      expect(ventasButton).toHaveText('ventas'),
      expect(ventasButton).toHaveClass('bg-tint-soft'),
      expect(ventasButton).toHaveClass('text-tint-text'),
      expect(ventasButton).not.toHaveClass('border-input'),
      expect(
        first(filter(all.selector('[data-tint]'), { has: ventasButton })),
      ).toHaveStyle('--tint-hue', `${answerHueOf('ventas')}`),
      expectAll(rows).toHaveCount(2),
      expect(inRow('Ana Souza', text('Área: ventas 80%'))).toExist(),
      expect(inRow('Carla Gomez', text('Área: ventas 50%'))).toExist(),
    )
  })

  test('marks the answer selected and offers Clear, which brings the button and the chats back', () => {
    const ventasButton = role('button', { name: 'Área: ventas' })

    scene(
      { update, view: classifierView },
      given(withHits(filtered('area', 'ventas'), [ventasOfAna, ventasOfCarla])),
      expectAll(rows).toHaveCount(2),
      click(ventasButton),
      ...openedPanel,
      expect(answerRow('ventas')).toHaveAttr('aria-pressed', 'true'),
      expect(within(answerRow('ventas'), selector('svg'))).toExist(),
      expect(answerRow('soporte')).toHaveAttr('aria-pressed', 'false'),
      expect(within(answerRow('soporte'), selector('svg'))).toBeAbsent(),
      click(answerRow('Clear')),
      ...closedPanel(),
      expect(areaMenuButton).toHaveText('Área'),
      expect(areaMenuButton).toHaveClass('border-input'),
      expectAll(rows).toHaveCount(4),
      expect(text('Verdict')).toBeAbsent(),
    )
  })

  test('moves from one answer to another', () => {
    scene(
      { update, view: classifierView },
      given(filtered('area', 'ventas')),
      click(role('button', { name: 'Área: ventas' })),
      ...openedPanel,
      click(answerRow('soporte')),
      expect(role('button', { name: 'Área: soporte' })).toExist(),
      expect(answerRow('soporte')).toHaveAttr('aria-pressed', 'true'),
      expect(answerRow('ventas')).toHaveAttr('aria-pressed', 'false'),
    )
  })

  test('says so when no message got the answer', () => {
    scene(
      { update, view: classifierView },
      given(withHits(filtered('area', 'contabilidad'), [])),
      expectAll(rows).toHaveCount(0),
      expect(text('No matches')).toExist(),
    )
  })
})

describe('the toggle of a yes/no', () => {
  test('starts off, named after the classifier', () => {
    scene(
      { update, view: classifierView },
      given(init()),
      expect(urgentToggle).toHaveAttr('aria-pressed', 'false'),
      expect(urgentToggle).toHaveClass('border-input'),
      expect(urgentToggle).not.toHaveAttr('aria-haspopup'),
    )
  })

  test('steps to yes in its colour, showing the messages found, then to no in its colour, then off', () => {
    const yesToggle = role('button', { name: 'Urgente: yes' })
    const noToggle = role('button', { name: 'Urgente: no' })
    const urgent = classifierOf('urgent')

    scene(
      { update, view: classifierView },
      given(withHits(init(), [ventasOfCarla])),
      click(urgentToggle),
      expect(yesToggle).toHaveAttr('aria-pressed', 'true'),
      expect(yesToggle).toHaveText('Urgente: yes'),
      expect(yesToggle).toHaveClass('bg-tint-soft'),
      expect(
        first(filter(all.selector('[data-tint]'), { has: yesToggle })),
      ).toHaveStyle('--tint-hue', `${answerHue(urgent, 'yes')}`),
      expectAll(rows).toHaveCount(1),
      expect(titleAt(0)).toHaveText('Carla Gomez'),
      expect(inRow('Carla Gomez', text('Urgente: yes 90%'))).toExist(),
      click(yesToggle),
      expect(noToggle).toHaveAttr('aria-pressed', 'true'),
      expect(noToggle).toHaveText('Urgente: no'),
      expect(noToggle).toHaveClass('bg-tint-soft'),
      expect(
        first(filter(all.selector('[data-tint]'), { has: noToggle })),
      ).toHaveStyle('--tint-hue', `${answerHue(urgent, 'no')}`),
      click(noToggle),
      expect(urgentToggle).toHaveAttr('aria-pressed', 'false'),
      expect(urgentToggle).toHaveText('Urgente'),
      expect(urgentToggle).toHaveClass('border-input'),
      expectAll(rows).toHaveCount(4),
    )
  })

  test('goes on to off from a no the address asked for', () => {
    const noToggle = role('button', { name: 'Urgente: no' })

    scene(
      { update, view: classifierView },
      given(filtered('urgent', 'no')),
      expect(noToggle).toHaveAttr('aria-pressed', 'true'),
      click(noToggle),
      expect(urgentToggle).toHaveAttr('aria-pressed', 'false'),
    )
  })
})

describe('the classifier filters together', () => {
  test('show a verdict for each filter on a message, from that message', () => {
    scene(
      { update, view: classifierView },
      given(
        withHits(
          modifyFields(filtered('area', 'ventas'), {
            classifierFilters: () => [
              ofAnswer('area', 'ventas'),
              ofAnswer('urgent', 'yes'),
            ],
          }),
          [ventasOfCarla],
        ),
      ),
      expectAll(rows).toHaveCount(1),
      expect(titleAt(0)).toHaveText('Carla Gomez'),
      expect(inRow('Carla Gomez', text('Área: ventas 50%'))).toExist(),
      expect(inRow('Carla Gomez', text('Urgente: yes 90%'))).toExist(),
    )
  })

  test('colour the verdict of a row with the hue of its answer, after a dot of its classifier', () => {
    const verdictBadge = inRow('Ana Souza', selector('[data-slot="badge"]'))

    scene(
      { update, view: classifierView },
      given(withHits(filtered('area', 'ventas'), [ventasOfAna])),
      expect(verdictBadge).toHaveAttr('data-variant', 'tint'),
      expect(verdictBadge).toHaveStyle(
        '--tint-hue',
        `${answerHueOf('ventas')}`,
      ),
      expect(
        inRow('Ana Souza', selector('[data-slot="tint-dot"]')),
      ).toHaveStyle('--tint-hue', `${area.hue}`),
    )
  })

  test('name no chat of their own: a classifier answers about messages', () => {
    scene(
      { update, view: classifierView },
      given(
        withHits(
          modifyFields(filtered('area', 'ventas'), { query: () => 'ana' }),
          [ventasOfAna],
        ),
      ),
      expectAll(rows).toHaveCount(1),
      expect(inRow('Ana Souza', text('Quiero comprar diez'))).toExist(),
    )
  })

  test('are ignored when their classifier is gone', () => {
    scene(
      {
        update,
        view: sceneView({ classifiers: [classifierOf('urgent')] }),
      },
      given(filtered('area', 'ventas')),
      expectAll(rows).toHaveCount(4),
      expect(text('Verdict')).toBeAbsent(),
    )
  })

  test('are ignored when their classifier no longer lists the answer', () => {
    scene(
      { update, view: classifierView },
      given(filtered('area', 'otro')),
      expectAll(rows).toHaveCount(4),
      expect(areaMenuButton).toHaveText('Área'),
    )
  })
})

describe('the results of a search', () => {
  const searchingFor = (query: string) =>
    modifyFields(init(), { query: () => query })

  const facturaOfAna = hitOf({
    chatJid: ANA,
    id: 'ana-factura',
    secondsAgo: 3 * HOUR,
    content: text_('Te paso la factura'),
  })

  const facturaOfBen = hitOf({
    chatJid: BEN,
    id: 'ben-factura',
    secondsAgo: 2 * DAY,
    content: text_('La factura vieja'),
  })

  test('are one row per message, in the order found, each with its own words and time', () => {
    scene(
      { update, view: sceneView() },
      given(withHits(searchingFor('factura'), [facturaOfAna, facturaOfBen])),
      expectAll(rows).toHaveCount(2),
      expect(titleAt(0)).toHaveText('Ana Souza'),
      expect(titleAt(1)).toHaveText('Ben Turner'),
      expect(inRow('Ana Souza', text('Te paso la factura'))).toExist(),
      expect(inRow('Ana Souza', text('Dinner at 8?'))).toBeAbsent(),
      expect(
        inRow('Ana Souza', text(listLabel(NOW - 3 * HOUR, NOW))),
      ).toExist(),
      expect(inRow('Ben Turner', text('La factura vieja'))).toExist(),
    )
  })

  test('show one row for each match, several for one chat', () => {
    const again = hitOf({
      chatJid: ANA,
      id: 'ana-factura-2',
      secondsAgo: 4 * HOUR,
      content: text_('Otra factura'),
    })

    scene(
      { update, view: sceneView() },
      given(withHits(searchingFor('factura'), [facturaOfAna, again])),
      expectAll(rows).toHaveCount(2),
      expect(titleAt(0)).toHaveText('Ana Souza'),
      expect(titleAt(1)).toHaveText('Ana Souza'),
    )
  })

  test('link to the message in its chat, under the address the chat is filed under', () => {
    const facturaOfCarla = hitOf({
      chatJid: CARLA_LID,
      id: 'carla-factura',
      secondsAgo: HOUR,
      content: text_('Factura'),
    })

    scene(
      { update, view: sceneView() },
      given(withHits(searchingFor('factura'), [facturaOfAna, facturaOfCarla])),
      expect(linkOf('Ana Souza')).toHaveAttr(
        'href',
        chatThreadHref(ANA, Option.some('them-ana-factura')),
      ),
      expect(linkOf('Carla Gomez')).toHaveAttr(
        'href',
        chatThreadHref(CARLA_LID, Option.some('them-carla-factura')),
      ),
    )
  })

  test('mark the message the address names as the current page', () => {
    scene(
      {
        update,
        view: sceneView({
          maybeSelectedMessageId: Option.some('them-ben-factura'),
        }),
      },
      given(withHits(searchingFor('factura'), [facturaOfAna, facturaOfBen])),
      expect(linkOf('Ben Turner')).toHaveAttr('aria-current', 'page'),
      expect(linkOf('Ana Souza')).not.toHaveAttr('aria-current'),
    )
  })

  test('say who wrote a message: me, or the sender in a group', () => {
    const mine = hitOf({
      chatJid: ANA,
      id: 'mine',
      secondsAgo: HOUR,
      isFromMe: true,
      content: text_('Mi factura'),
    })
    const inGroup = hitOf({
      chatJid: DESIGN,
      id: 'group',
      secondsAgo: 2 * HOUR,
      maybeSender: Option.some(BEN),
      content: text_('Factura del grupo'),
    })
    const byPushName = hitOf({
      chatJid: DESIGN,
      id: 'stranger',
      secondsAgo: 3 * HOUR,
      maybeSender: Option.some(jidOf('5491100000077@s.whatsapp.net')),
      maybePushName: Option.some('Dora'),
      content: text_('Factura de Dora'),
    })

    scene(
      { update, view: sceneView() },
      given(withHits(searchingFor('factura'), [mine, inGroup, byPushName])),
      expect(text('You: Mi factura')).toExist(),
      expect(text('Ben Turner: Factura del grupo')).toExist(),
      expect(text('Dora: Factura de Dora')).toExist(),
    )
  })

  test('start a long message shortly before the words that matched', () => {
    const long = hitOf({
      chatJid: ANA,
      id: 'long',
      secondsAgo: HOUR,
      content: text_(
        'Te escribo porque necesito que me mandes de nuevo la factura de enero',
      ),
    })

    scene(
      { update, view: sceneView() },
      given(withHits(searchingFor('FACTURA'), [long])),
      expect(text('…des de nuevo la factura de enero')).toExist(),
    )
  })

  test('come after the chats the query names, and count both', () => {
    scene(
      { update, view: sceneView() },
      given(withHits(searchingFor('ben'), [facturaOfAna], 12)),
      expectAll(rows).toHaveCount(3),
      expect(titleAt(0)).toHaveText('Ben Turner'),
      expect(titleAt(1)).toHaveText('Ana Souza'),
      expect(text('13 results')).toExist(),
    )
  })

  test('offer more while there are more, and asks for them', () => {
    const showMore = role('button', { name: 'Show more' })

    scene(
      { update, view: sceneView() },
      given(withHits(searchingFor('factura'), [facturaOfAna], 2)),
      expect(showMore).toExist(),
      click(showMore),
      expect(showMore).toExist(),
    )

    scene(
      { update, view: sceneView() },
      given(withHits(searchingFor('factura'), [facturaOfAna, facturaOfBen])),
      expect(showMore).toBeAbsent(),
    )
  })

  test('leave out a message whose chat is no longer in the directory', () => {
    scene(
      { update, view: sceneView({ directory: directoryOf([ben]) }) },
      given(withHits(searchingFor('factura'), [facturaOfAna, facturaOfBen])),
      expectAll(rows).toHaveCount(1),
      expect(titleAt(0)).toHaveText('Ben Turner'),
    )
  })

  test('show a spinner until the first ones arrive, with no chat to show meanwhile', () => {
    scene(
      { update, view: sceneView() },
      given(searchingFor('factura')),
      expect(role('status', { name: 'Searching' })).toExist(),
      expect(text('No matches')).toBeAbsent(),
    )
  })

  test('show the chats the query names while the messages are on their way', () => {
    scene(
      { update, view: sceneView() },
      given(searchingFor('ana')),
      expectAll(rows).toHaveCount(1),
      expect(role('status', { name: 'Searching' })).toBeAbsent(),
    )
  })

  test('say what went wrong, keeping the chats the query names', () => {
    scene(
      { update, view: sceneView() },
      given(
        receiveResults(
          searchingFor('ana'),
          MessageSearch.Results.Failed({ reason: 'search messages' }),
        ),
      ),
      expect(text('The search failed')).toExist(),
      expect(text('search messages')).toExist(),
      expectAll(rows).toHaveCount(1),
    )
  })

  test('are forgotten by the plain list, which shows the chats again', () => {
    scene(
      { update, view: sceneView() },
      given(withHits(init(), [facturaOfAna])),
      expectAll(rows).toHaveCount(4),
      expect(text('Te paso la factura')).toBeAbsent(),
    )
  })
})
