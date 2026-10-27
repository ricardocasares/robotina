import { Match, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Icon, Nav } from '@whatsabi/ui'

// MODEL

const InboxSection = Schema.Literals(['Chats', 'Contacts', 'Agent'])
type InboxSection = typeof InboxSection.Type

const SettingsSection = Schema.Literals([
  'Appearance',
  'Linked devices',
  'About',
])
type SettingsSection = typeof SettingsSection.Type

const INBOX_SECTIONS: ReadonlyArray<InboxSection> = [
  'Chats',
  'Contacts',
  'Agent',
]
const SETTINGS_SECTIONS: ReadonlyArray<SettingsSection> = [
  'Appearance',
  'Linked devices',
  'About',
]

export const Model = Schema.Struct({
  inboxSection: InboxSection,
  iconsSection: SettingsSection,
  settingsSection: SettingsSection,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  inboxSection: 'Chats',
  iconsSection: 'Appearance',
  settingsSection: 'Linked devices',
})

// MESSAGE

export const Message = defineMessageUnion({
  ClickedInboxLink: { section: InboxSection },
  ClickedIconsLink: { section: SettingsSection },
  ClickedSettingsLink: { section: SettingsSection },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedInboxLink: ({ section }) => ({
      model: modifyFields(model, { inboxSection: () => section }),
    }),

    ClickedIconsLink: ({ section }) => ({
      model: modifyFields(model, { iconsSection: () => section }),
    }),

    ClickedSettingsLink: ({ section }) => ({
      model: modifyFields(model, { settingsSection: () => section }),
    }),
  })

// VIEW

const inboxHref = (section: InboxSection): string =>
  Match.value(section).pipe(
    Match.withReturnType<string>(),
    Match.when('Chats', () => '#chats'),
    Match.when('Contacts', () => '#contacts'),
    Match.when('Agent', () => '#agent'),
    Match.exhaustive,
  )

const settingsHref = (section: SettingsSection): string =>
  Match.value(section).pipe(
    Match.withReturnType<string>(),
    Match.when('Appearance', () => '#appearance'),
    Match.when('Linked devices', () => '#linked-devices'),
    Match.when('About', () => '#about'),
    Match.exhaustive,
  )

const settingsIcon = (section: SettingsSection): Html =>
  Match.value(section).pipe(
    Match.withReturnType<Html>(),
    Match.when('Appearance', () => Icon.sun('')),
    Match.when('Linked devices', () => Icon.monitor('')),
    Match.when('About', () => Icon.info('')),
    Match.exhaustive,
  )

const settingsSummary = (section: SettingsSection): string =>
  Match.value(section).pipe(
    Match.withReturnType<string>(),
    Match.when('Appearance', () => 'Light, dark or follow your system.'),
    Match.when('Linked devices', () => 'Your phone and this laptop.'),
    Match.when('About', () => 'Whatsabi 0.1, built on Foldkit.'),
    Match.exhaustive,
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Nav.view<Message, InboxSection>(
    {
      items: INBOX_SECTIONS,
      ariaLabel: 'Inbox',
      toHref: inboxHref,
      isItemCurrent: section => section === model.inboxSection,
      itemToContent: section => [section],
      itemToAttributes: section => [
        h.OnClick(Message.ClickedInboxLink({ section })),
      ],
    },
    h,
  )

const verticalDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Nav.view<Message, SettingsSection>(
    {
      items: SETTINGS_SECTIONS,
      ariaLabel: 'Settings',
      orientation: 'vertical',
      toHref: settingsHref,
      isItemCurrent: section => section === model.iconsSection,
      itemToContent: section => [section],
      itemToIcon: settingsIcon,
      itemToAttributes: section => [
        h.OnClick(Message.ClickedIconsLink({ section })),
      ],
      className: 'w-48',
    },
    h,
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full max-w-md gap-6')],
    [
      Nav.view<Message, SettingsSection>(
        {
          items: SETTINGS_SECTIONS,
          ariaLabel: 'Settings sections',
          orientation: 'vertical',
          toHref: settingsHref,
          isItemCurrent: section => section === model.settingsSection,
          itemToContent: section => [section],
          itemToIcon: settingsIcon,
          itemToAttributes: section => [
            h.OnClick(Message.ClickedSettingsLink({ section })),
          ],
          className: 'w-44 shrink-0',
        },
        h,
      ),
      h.div(
        [h.Class('flex flex-col gap-1 text-xs/relaxed')],
        [
          h.h3([h.Class('text-sm font-medium')], [model.settingsSection]),
          h.p(
            [h.Class('text-muted-foreground')],
            [settingsSummary(model.settingsSection)],
          ),
        ],
      ),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Nav.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.withReturnType<Html>(),
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('vertical', () => verticalDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
