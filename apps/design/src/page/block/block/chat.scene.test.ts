import { Effect, Schema, Stream } from 'effect'
import { Command as FoldkitCommand } from 'foldkit'
import * as Mount from 'foldkit/mount'
import {
  Command,
  Mount as SceneMount,
  Subscription,
  click,
  expect,
  given,
  keydown,
  role,
  scene,
  text,
  type as typeInto,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import { Animation } from '@foldkit/ui'
import { Dialog, Tabs, VirtualList } from '@robotina/ui'

import {
  DetermineSendTime,
  FocusSearch,
  Message,
  init,
  update,
  view,
} from './chat'

const ObserveVirtualList = Mount.defineStream('ObserveVirtualList', {
  args: { id: Schema.String },
  messages: [VirtualList.Message.ResizedContainer],
  execute: () => Stream.never,
})

const ANA = 'chat-thread-ana-souza'

const threadMeasured = (id: string) =>
  SceneMount.resolve(
    ObserveVirtualList({ id }),
    VirtualList.Message.ResizedContainer({
      containerWidth: 640,
      containerHeight: 20_000,
    }),
  )

const ApplyScroll = FoldkitCommand.define('ApplyScroll', {
  args: { id: Schema.String },
  messages: [VirtualList.Message.CompletedApplyScroll],
  execute: () => Effect.never,
})

const scrolled = Command.resolve(
  ApplyScroll,
  VirtualList.Message.CompletedApplyScroll({
    version: 0,
    outcome: { _tag: 'Skipped' },
  }),
)

const threadMeasuredAfterSwitch = (conversationId: string) =>
  Subscription.emit(
    Message.GotThreadListMessage({
      id: conversationId,
      message: VirtualList.Message.ResizedContainer({
        containerWidth: 640,
        containerHeight: 20_000,
      }),
    }),
  )

const focusedTab = Command.resolve(
  Tabs.FocusTab,
  Tabs.Message.CompletedFocusTab(),
)

const anaRow = role('button', { name: /Ana Souza/ })
const designRow = role('button', { name: /Design review/ })
const momRow = role('button', { name: /Mom/ })
const mariaRow = role('button', { name: /Maria Santos/ })
const searchField = role('textbox', { name: 'Search chats' })
const composer = role('textbox', { name: 'Message' })
const send = role('button', { name: 'Send' })
const suggestReplies = role('button', { name: 'Suggest replies' })

describe('Chat', () => {
  test('the first render shows the list, the open thread and the contact panel', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      expect(role('heading', { name: 'Chats' })).toExist(),
      expect(searchField).toExist(),
      expect(role('tab', { name: 'All' })).toHaveAttr('aria-selected', 'true'),
      expect(role('tab', { name: 'Unread' })).toExist(),
      expect(role('tab', { name: 'Groups' })).toExist(),
      expect(anaRow).toHaveAttr('data-selected', ''),
      expect(designRow).not.toHaveAttr('data-selected'),
      expect(momRow).toExist(),
      expect(mariaRow).toExist(),
      expect(role('heading', { name: 'Ana Souza' })).toExist(),
      expect(text('online')).toExist(),
      expect(role('button', { name: 'Call' })).toExist(),
      expect(role('button', { name: 'Search chats' })).toExist(),
      expect(role('button', { name: 'Conversation actions' })).toExist(),
      expect(text('Yesterday')).toExist(),
      expect(text('Hey! Did the venue confirm for Saturday?')).toExist(),
      expect(composer).toExist(),
      expect(send).toBeDisabled(),
      expect(suggestReplies).toHaveAttr('aria-pressed', 'false'),
      expect(role('button', { name: 'Attach a file' })).toExist(),
      expect(role('switch', { name: 'Mute' })).toHaveAttr(
        'aria-checked',
        'false',
      ),
      expect(role('button', { name: 'Shared media' })).toExist(),
      expect(role('button', { name: 'Block' })).toExist(),
      expect(text('+55 11 91234 5678')).toExist(),
    )
  })

  test('selecting another conversation swaps the thread', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      click(designRow),
      threadMeasuredAfterSwitch('design-review'),
      scrolled,
      expect(designRow).toHaveAttr('data-selected', ''),
      expect(anaRow).not.toHaveAttr('data-selected'),
      expect(role('heading', { name: 'Design review' })).toExist(),
      expect(text('Priya, Ben, Maria and you')).toExist(),
      expect(text('Uploaded the new mocks to the shared folder.')).toExist(),
      expect(text('Hey! Did the venue confirm for Saturday?')).toBeAbsent(),
      expect(role('button', { name: 'Back to chats' })).toExist(),
    )
  })

  test('typing and sending appends the message to the thread', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      typeInto(composer, 'On my way, five minutes.'),
      expect(composer).toHaveValue('On my way, five minutes.'),
      expect(send).toBeEnabled(),
      click(send),
      Command.resolve(
        DetermineSendTime,
        Message.CompletedDetermineSendTime({
          conversationId: 'ana-souza',
          text: 'On my way, five minutes.',
          epochMillis: 1_700_000_000_000,
        }),
      ),
      scrolled,
      expect(text('On my way, five minutes.')).toExist(),
      expect(text('You: On my way, five minutes.')).toExist(),
      expect(composer).toHaveValue(''),
      expect(send).toBeDisabled(),
    )
  })

  test('Enter sends the message too', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      typeInto(composer, 'Running late, start without me.'),
      keydown(composer, 'Enter'),
      Command.resolve(
        DetermineSendTime,
        Message.CompletedDetermineSendTime({
          conversationId: 'ana-souza',
          text: 'Running late, start without me.',
          epochMillis: 1_700_000_000_000,
        }),
      ),
      scrolled,
      expect(text('Running late, start without me.')).toExist(),
      expect(composer).toHaveValue(''),
    )
  })

  test('the attach button sends a photo', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      click(role('button', { name: 'Attach a file' })),
      Command.resolve(
        DetermineSendTime,
        Message.CompletedDetermineSendTime({
          conversationId: 'ana-souza',
          text: 'Photo: IMG_0412.jpg, 2.4 MB',
          epochMillis: 1_700_000_000_000,
        }),
      ),
      scrolled,
      expect(text('Photo: IMG_0412.jpg, 2.4 MB')).toExist(),
    )
  })

  test('the Unread and Groups tabs narrow the list', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      click(role('tab', { name: 'Unread' })),
      focusedTab,
      expect(designRow).toExist(),
      expect(mariaRow).toExist(),
      expect(momRow).toBeAbsent(),
      expect(anaRow).toBeAbsent(),
      click(role('tab', { name: 'Groups' })),
      focusedTab,
      expect(designRow).toExist(),
      expect(mariaRow).toBeAbsent(),
    )
  })

  test('the search field filters the list and can be cleared', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      typeInto(searchField, 'mom'),
      expect(momRow).toExist(),
      expect(anaRow).toBeAbsent(),
      click(role('button', { name: 'Clear the search' })),
      expect(anaRow).toExist(),
      typeInto(searchField, 'zzz'),
      expect(text('No chats match.')).toExist(),
    )
  })

  test('Suggest replies offers the agent’s answers, and one fills the composer', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      expect(role('button', { name: 'See you Saturday!' })).toBeAbsent(),
      click(suggestReplies),
      expect(suggestReplies).toHaveAttr('aria-pressed', 'true'),
      expect(role('button', { name: 'See you Saturday!' })).toExist(),
      click(role('button', { name: 'See you Saturday!' })),
      expect(composer).toHaveValue('See you Saturday!'),
      expect(send).toBeEnabled(),
    )
  })

  test('the Mute switch in the contact panel toggles', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      click(role('switch', { name: 'Mute' })),
      expect(role('switch', { name: 'Mute' })).toHaveAttr(
        'aria-checked',
        'true',
      ),
    )
  })

  test('the Call button starts and ends a call', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      expect(text('Calling…')).toBeAbsent(),
      click(role('button', { name: 'Call' })),
      expect(text('Calling…')).toExist(),
      click(role('button', { name: 'End the call' })),
      expect(text('Calling…')).toBeAbsent(),
    )
  })

  test('the header search button focuses the search field', () => {
    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      click(role('button', { name: 'Search chats' })),
      Command.resolve(FocusSearch, Message.CompletedFocusSearch()),
    )
  })

  test('Block asks first, then blocks the contact and locks the composer', () => {
    const paintedAfterOpening = Command.resolveAll(
      [
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 1 }),
      ],
      [
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 1 }),
      ],
    )

    scene(
      { update, view },
      given(init()),
      threadMeasured(ANA),
      scrolled,
      click(role('button', { name: 'Block' })),
      Command.resolve(Dialog.ShowDialog, Dialog.Message.SucceededShowDialog()),
      SceneMount.resolve(
        Dialog.AcquireResources,
        Dialog.Message.SucceededAcquireResources(),
      ),
      paintedAfterOpening,
      Command.resolve(
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 1 }),
      ),
      expect(text('Block Ana Souza?')).toExist(),
      click(role('button', { name: 'Block contact' })),
      Command.resolve(
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 2 }),
      ),
      Command.resolve(
        Animation.WaitForAnimationSettled,
        Animation.Message.EndedAnimation({ generation: 2 }),
      ),
      Command.resolve(
        Dialog.CloseDialog,
        Dialog.Message.CompletedCloseDialog(),
      ),
      SceneMount.expectEnded(Dialog.AcquireResources),
      expect(role('button', { name: 'Unblock' })).toExist(),
      expect(text('Blocked')).toExist(),
      expect(composer).toBeDisabled(),
      expect(send).toBeDisabled(),
      click(role('button', { name: 'Unblock' })),
      expect(composer).toBeEnabled(),
      expect(role('button', { name: 'Block' })).toExist(),
    )
  })
})
