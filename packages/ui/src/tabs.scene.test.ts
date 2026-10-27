import { Option, Schema } from 'effect'
import { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import {
  Command,
  click,
  expect,
  given,
  keydown,
  role,
  scene,
  selector,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Tabs from './tabs'

const ChatTab = Schema.Literals(['Chats', 'Contacts', 'Agent'])
type ChatTab = typeof ChatTab.Type

const chatTabs: ReadonlyArray<ChatTab> = ['Chats', 'Contacts', 'Agent']

const ChatTabs = Tabs.create<ChatTab>()

const Message = defineMessageUnion({
  GotTabsMessage: { message: Tabs.Message },
})
type Message = typeof Message.Type

const Model = Schema.Struct({
  tabs: Tabs.Model,
  selectedTab: ChatTab,
})
type Model = typeof Model.Type

const foldTabs = Update.foldChild({
  update: ChatTabs.update,
  read: (model: Model) => Option.some(model.tabs),
  write: (model, nextTabs) => modifyFields(model, { tabs: () => nextTabs }),
  toParentMessage: message => Message.GotTabsMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel => ({
      model: modifyFields(stepModel, { selectedTab: () => value }),
    }),
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotTabsMessage: ({ message: tabsMessage }) => foldTabs(model, tabsMessage),
  })

type Options = Readonly<{
  variant?: Tabs.Variant
  orientation?: Tabs.Orientation
  panelMount?: Tabs.PanelMount
  disabledTab?: ChatTab
  className?: string
}>

const view =
  ({ disabledTab, ...options }: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.submodel({
      slotId: model.tabs.id,
      model: model.tabs,
      view: ChatTabs.view,
      viewInputs: {
        tabs: chatTabs,
        selectedValue: model.selectedTab,
        ariaLabel: 'Inbox',
        tabToContent: tab => [tab],
        panelToContent: tab => [h.p([], [`The ${tab} panel`])],
        ...(disabledTab === undefined
          ? {}
          : { isTabDisabled: (tab: ChatTab) => tab === disabledTab }),
        ...options,
      },
      toParentMessage: message => Message.GotTabsMessage({ message }),
    })

const initialModel: Model = {
  tabs: Tabs.init({ id: 'inbox' }),
  selectedTab: 'Chats',
}

const tablist = role('tablist', { name: 'Inbox' })
const chats = role('tab', { name: 'Chats' })
const contacts = role('tab', { name: 'Contacts' })
const agent = role('tab', { name: 'Agent' })
const panel = role('tabpanel')
const root = selector('[data-slot="tabs"]')

const focused = Command.resolve(Tabs.FocusTab, Tabs.Message.CompletedFocusTab())

describe('Tabs', () => {
  test("renders Foldkit's roles and the filled Mira classes", () => {
    scene(
      { update, view: view() },
      given(initialModel),
      expect(tablist).toHaveAttr('aria-orientation', 'horizontal'),
      expect(tablist).toHaveAttr('data-variant', 'default'),
      expect(tablist).toHaveClass('bg-muted'),
      expect(tablist).toHaveClass('rounded-lg'),
      expect(tablist).toHaveClass('p-[3px]'),
      expect(tablist).toHaveClass('group-data-horizontal/tabs:h-8'),
      expect(root).toHaveAttr('data-horizontal', ''),
      expect(root).toHaveClass('data-horizontal:flex-col'),
      expect(chats).toHaveClass('rounded-md'),
      expect(chats).toHaveClass('text-foreground/60'),
      expect(chats).toHaveClass('data-selected:bg-background'),
    )
  })

  test('the selected tab carries the hook and owns the visible panel', () => {
    scene(
      { update, view: view() },
      given(initialModel),
      expect(chats).toHaveAttr('aria-selected', 'true'),
      expect(chats).toHaveAttr('data-selected', ''),
      expect(contacts).toHaveAttr('aria-selected', 'false'),
      expect(contacts).not.toHaveAttr('data-selected'),
      expect(panel).toHaveText('The Chats panel'),
      expect(panel).toHaveAttr('aria-labelledby', 'inbox-tab-0'),
      expect(panel).toHaveClass('text-xs/relaxed'),
    )
  })

  test('the line variant has a transparent list and the underline hook', () => {
    scene(
      { update, view: view({ variant: 'line' }) },
      given(initialModel),
      expect(tablist).toHaveAttr('data-variant', 'line'),
      expect(tablist).toHaveClass('bg-transparent'),
      expect(tablist).toHaveClass('gap-1'),
      expect(tablist).not.toHaveClass('bg-muted'),
      expect(chats).toHaveClass(
        'group-data-[variant=line]/tabs-list:data-selected:after:opacity-100',
      ),
    )
  })

  test('the vertical orientation flips the root and the arrow keys', () => {
    scene(
      { update, view: view({ orientation: 'Vertical' }) },
      given(initialModel),
      expect(root).toHaveAttr('data-vertical', ''),
      expect(root).not.toHaveAttr('data-horizontal'),
      expect(tablist).toHaveAttr('aria-orientation', 'vertical'),
      expect(tablist).toHaveClass('group-data-vertical/tabs:flex-col'),
      keydown(chats, 'ArrowDown'),
      focused,
      expect(contacts).toHaveAttr('aria-selected', 'true'),
    )
  })

  test('clicking a tab selects it through the parent Model', () => {
    scene(
      { update, view: view() },
      given(initialModel),
      click(contacts),
      focused,
      expect(contacts).toHaveAttr('aria-selected', 'true'),
      expect(contacts).toHaveAttr('data-selected', ''),
      expect(chats).not.toHaveAttr('data-selected'),
      expect(panel).toHaveText('The Contacts panel'),
    )
  })

  test('the arrow keys move the selection and Home and End jump', () => {
    scene(
      { update, view: view() },
      given(initialModel),
      keydown(chats, 'ArrowRight'),
      focused,
      expect(contacts).toHaveAttr('aria-selected', 'true'),
      keydown(contacts, 'End'),
      focused,
      expect(agent).toHaveAttr('aria-selected', 'true'),
      keydown(agent, 'Home'),
      focused,
      expect(chats).toHaveAttr('aria-selected', 'true'),
    )
  })

  test('a disabled tab carries the hook and is skipped', () => {
    scene(
      { update, view: view({ disabledTab: 'Contacts' }) },
      given(initialModel),
      expect(contacts).toHaveAttr('data-disabled', ''),
      expect(contacts).toBeDisabled(),
      expect(contacts).toHaveClass('data-disabled:opacity-50'),
      keydown(chats, 'ArrowRight'),
      focused,
      expect(agent).toHaveAttr('aria-selected', 'true'),
    )
  })

  test('with every panel mounted, the inactive ones are hidden', () => {
    scene(
      { update, view: view({ panelMount: 'All' }) },
      given(initialModel),
      expect(selector('#inbox-panel-0')).not.toHaveAttr('hidden'),
      expect(selector('#inbox-panel-1')).toHaveAttr('hidden'),
      expect(contacts).toHaveAttr('aria-controls', 'inbox-panel-1'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'w-full' }) },
      given(initialModel),
      expect(root).toHaveClass('w-full'),
    )
  })
})
