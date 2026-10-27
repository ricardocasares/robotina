import { Match, Option, Schema } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Tabs } from '@whatsabi/ui'

// MODEL

const InboxTab = Schema.Literals(['Chats', 'Contacts', 'Agent'])
type InboxTab = typeof InboxTab.Type

const AccountTab = Schema.Literals(['Overview', 'Devices', 'Privacy'])
type AccountTab = typeof AccountTab.Type

const SettingsTab = Schema.Literals(['General', 'Notifications', 'Storage'])
type SettingsTab = typeof SettingsTab.Type

const INBOX_TABS: ReadonlyArray<InboxTab> = ['Chats', 'Contacts', 'Agent']
const ACCOUNT_TABS: ReadonlyArray<AccountTab> = [
  'Overview',
  'Devices',
  'Privacy',
]
const SETTINGS_TABS: ReadonlyArray<SettingsTab> = [
  'General',
  'Notifications',
  'Storage',
]

const InboxTabs = Tabs.create<InboxTab>()
const AccountTabs = Tabs.create<AccountTab>()
const SettingsTabs = Tabs.create<SettingsTab>()

export const Model = Schema.Struct({
  inboxTabs: Tabs.Model,
  inboxTab: InboxTab,
  accountTabs: Tabs.Model,
  accountTab: AccountTab,
  settingsTabs: Tabs.Model,
  settingsTab: SettingsTab,
  manualTabs: Tabs.Model,
  manualTab: InboxTab,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  inboxTabs: Tabs.init({ id: 'tabs-demo-inbox' }),
  inboxTab: 'Chats',
  accountTabs: Tabs.init({ id: 'tabs-demo-account' }),
  accountTab: 'Overview',
  settingsTabs: Tabs.init({ id: 'tabs-demo-settings' }),
  settingsTab: 'General',
  manualTabs: Tabs.init({ id: 'tabs-demo-manual', activationMode: 'Manual' }),
  manualTab: 'Chats',
})

// MESSAGE

export const Message = defineMessageUnion({
  GotInboxTabsMessage: { message: Tabs.Message },
  GotAccountTabsMessage: { message: Tabs.Message },
  GotSettingsTabsMessage: { message: Tabs.Message },
  GotManualTabsMessage: { message: Tabs.Message },
})
export type Message = typeof Message.Type

// UPDATE

const foldInboxTabs = Update.foldChild({
  update: InboxTabs.update,
  read: (model: Model) => Option.some(model.inboxTabs),
  write: (model, nextInboxTabs) =>
    modifyFields(model, { inboxTabs: () => nextInboxTabs }),
  toParentMessage: message => Message.GotInboxTabsMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel => ({
      model: modifyFields(stepModel, { inboxTab: () => value }),
    }),
})

const foldAccountTabs = Update.foldChild({
  update: AccountTabs.update,
  read: (model: Model) => Option.some(model.accountTabs),
  write: (model, nextAccountTabs) =>
    modifyFields(model, { accountTabs: () => nextAccountTabs }),
  toParentMessage: message => Message.GotAccountTabsMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel => ({
      model: modifyFields(stepModel, { accountTab: () => value }),
    }),
})

const foldSettingsTabs = Update.foldChild({
  update: SettingsTabs.update,
  read: (model: Model) => Option.some(model.settingsTabs),
  write: (model, nextSettingsTabs) =>
    modifyFields(model, { settingsTabs: () => nextSettingsTabs }),
  toParentMessage: message => Message.GotSettingsTabsMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel => ({
      model: modifyFields(stepModel, { settingsTab: () => value }),
    }),
})

const foldManualTabs = Update.foldChild({
  update: InboxTabs.update,
  read: (model: Model) => Option.some(model.manualTabs),
  write: (model, nextManualTabs) =>
    modifyFields(model, { manualTabs: () => nextManualTabs }),
  toParentMessage: message => Message.GotManualTabsMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel => ({
      model: modifyFields(stepModel, { manualTab: () => value }),
    }),
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotInboxTabsMessage: ({ message: tabsMessage }) =>
      foldInboxTabs(model, tabsMessage),

    GotAccountTabsMessage: ({ message: tabsMessage }) =>
      foldAccountTabs(model, tabsMessage),

    GotSettingsTabsMessage: ({ message: tabsMessage }) =>
      foldSettingsTabs(model, tabsMessage),

    GotManualTabsMessage: ({ message: tabsMessage }) =>
      foldManualTabs(model, tabsMessage),
  })

// VIEW

const panelText = (
  heading: string,
  body: string,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.p([h.Class('font-medium')], [heading]),
  h.p([h.Class('mt-1 text-muted-foreground')], [body]),
]

const inboxPanel = (
  tab: InboxTab,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Match.value(tab).pipe(
    Match.withReturnType<ReadonlyArray<Html>>(),
    Match.when('Chats', () =>
      panelText('12 conversations', '3 are waiting for a reply.', h),
    ),
    Match.when('Contacts', () =>
      panelText('48 contacts', 'Synced from your phone this morning.', h),
    ),
    Match.when('Agent', () =>
      panelText(
        '5 chats summarised',
        'The agent read them while you slept.',
        h,
      ),
    ),
    Match.exhaustive,
  )

const accountPanel = (
  tab: AccountTab,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Match.value(tab).pipe(
    Match.withReturnType<ReadonlyArray<Html>>(),
    Match.when('Overview', () =>
      panelText('Ana Souza', 'On Whatsabi since March.', h),
    ),
    Match.when('Devices', () =>
      panelText('2 linked devices', 'Your phone and this laptop.', h),
    ),
    Match.when('Privacy', () =>
      panelText('Read receipts are off', 'Only you see when you read.', h),
    ),
    Match.exhaustive,
  )

const settingsPanel = (
  tab: SettingsTab,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Match.value(tab).pipe(
    Match.withReturnType<ReadonlyArray<Html>>(),
    Match.when('General', () =>
      panelText('Language and time zone', 'Both follow your phone.', h),
    ),
    Match.when('Notifications', () =>
      panelText('Mentions and replies', 'Everything else stays quiet.', h),
    ),
    Match.when('Storage', () =>
      panelText('1.2 GB of media', '312 MB of it is over a year old.', h),
    ),
    Match.exhaustive,
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.inboxTabs.id,
    model: model.inboxTabs,
    view: InboxTabs.view,
    viewInputs: {
      tabs: INBOX_TABS,
      selectedValue: model.inboxTab,
      ariaLabel: 'Inbox',
      tabToContent: tab => [tab],
      panelToContent: tab => inboxPanel(tab, h),
      className: 'w-72',
      panelClassName: 'rounded-lg p-3 ring-1 ring-foreground/10',
    },
    toParentMessage: message => Message.GotInboxTabsMessage({ message }),
  })

const lineDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.accountTabs.id,
    model: model.accountTabs,
    view: AccountTabs.view,
    viewInputs: {
      tabs: ACCOUNT_TABS,
      selectedValue: model.accountTab,
      ariaLabel: 'Account',
      variant: 'line',
      tabToContent: tab => [tab],
      panelToContent: tab => accountPanel(tab, h),
      className: 'w-72',
      panelClassName: 'pt-2',
    },
    toParentMessage: message => Message.GotAccountTabsMessage({ message }),
  })

const verticalDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.settingsTabs.id,
    model: model.settingsTabs,
    view: SettingsTabs.view,
    viewInputs: {
      tabs: SETTINGS_TABS,
      selectedValue: model.settingsTab,
      ariaLabel: 'Settings',
      orientation: 'Vertical',
      tabToContent: tab => [tab],
      panelToContent: tab => settingsPanel(tab, h),
      className: 'w-80',
      panelClassName: 'px-2',
    },
    toParentMessage: message => Message.GotSettingsTabsMessage({ message }),
  })

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.manualTabs.id,
    model: model.manualTabs,
    view: InboxTabs.view,
    viewInputs: {
      tabs: INBOX_TABS,
      selectedValue: model.manualTab,
      ariaLabel: 'Inbox, manual activation',
      isTabDisabled: tab => tab === 'Agent',
      tabToContent: (tab, { isDisabled }) =>
        isDisabled ? [tab, ' (soon)'] : [tab],
      panelToContent: tab => inboxPanel(tab, h),
      className: 'w-72',
      panelClassName: 'rounded-lg p-3 ring-1 ring-foreground/10',
    },
    toParentMessage: message => Message.GotManualTabsMessage({ message }),
  })

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Tabs.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.withReturnType<Html>(),
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('line', () => lineDemo(model, h)),
      Match.when('vertical', () => verticalDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
