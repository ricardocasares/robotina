import { Array, Match, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Badge, Card, Checkbox } from '@whatsabi/ui'

// DOMAIN

const Setting = Schema.Literals([
  'KeepSignedIn',
  'BackupHistory',
  'Checked',
  'Indeterminate',
  'Disabled',
  'DisabledChecked',
  'ReadOnly',
])
type Setting = typeof Setting.Type

const Chat = Schema.Literals(['family', 'work', 'football'])
type Chat = typeof Chat.Type

const CHATS: ReadonlyArray<Chat> = ['family', 'work', 'football']

const CHAT_LABELS: Readonly<Record<Chat, string>> = {
  family: 'Family',
  work: 'Work',
  football: 'Football club',
}

const Permission = Schema.Literals([
  'ReadMessages',
  'DraftReplies',
  'SendReplies',
  'DeleteMessages',
])
type Permission = typeof Permission.Type

type PermissionEntry = Readonly<{
  permission: Permission
  label: string
  description: string
}>

const PERMISSIONS: ReadonlyArray<PermissionEntry> = [
  {
    permission: 'ReadMessages',
    label: 'Read messages',
    description: 'See new messages in the chats you share with it.',
  },
  {
    permission: 'DraftReplies',
    label: 'Draft replies',
    description: 'Write a reply and leave it for you to review.',
  },
  {
    permission: 'SendReplies',
    label: 'Send replies',
    description: 'Send drafts without waiting for you. Needs drafting.',
  },
  {
    permission: 'DeleteMessages',
    label: 'Delete messages',
    description: 'Remove messages for everyone. Off unless you ask for it.',
  },
]

const withMember = <Member>(
  members: ReadonlyArray<Member>,
  member: Member,
  isMember: boolean,
): ReadonlyArray<Member> => {
  if (!isMember) {
    return Array.filter(members, current => current !== member)
  } else if (Array.contains(members, member)) {
    return members
  } else {
    return Array.append(members, member)
  }
}

// MODEL

export const Model = Schema.Struct({
  checkedSettings: Schema.Array(Setting),
  exportedChats: Schema.Array(Chat),
  allowedPermissions: Schema.Array(Permission),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  checkedSettings: ['Checked', 'DisabledChecked', 'ReadOnly'],
  exportedChats: ['family'],
  allowedPermissions: ['ReadMessages', 'DraftReplies'],
})

// MESSAGE

export const Message = defineMessageUnion({
  ToggledSetting: { setting: Setting, isChecked: Schema.Boolean },
  ToggledChat: { chat: Chat, isChecked: Schema.Boolean },
  ToggledAllChats: { isChecked: Schema.Boolean },
  ToggledPermission: { permission: Permission, isChecked: Schema.Boolean },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledSetting: ({ setting, isChecked }) => ({
      model: modifyFields(model, {
        checkedSettings: settings => withMember(settings, setting, isChecked),
      }),
    }),
    ToggledChat: ({ chat, isChecked }) => ({
      model: modifyFields(model, {
        exportedChats: chats => withMember(chats, chat, isChecked),
      }),
    }),
    ToggledAllChats: ({ isChecked }) => ({
      model: modifyFields(model, {
        exportedChats: () => (isChecked ? CHATS : []),
      }),
    }),
    ToggledPermission: ({ permission, isChecked }) => ({
      model: modifyFields(model, {
        allowedPermissions: permissions =>
          withMember(permissions, permission, isChecked),
      }),
    }),
  })

// VIEW

type CheckboxOptions = Omit<
  Checkbox.ViewConfig<Message>,
  'id' | 'isChecked' | 'onToggle'
>

const settingCheckbox = (
  model: Model,
  setting: Setting,
  options: CheckboxOptions,
  h: HtmlBuilder<Message>,
): Html =>
  Checkbox.view(
    {
      id: `checkbox-${setting}`,
      isChecked: Array.contains(model.checkedSettings, setting),
      onToggle: isChecked => Message.ToggledSetting({ setting, isChecked }),
      ...options,
    },
    h,
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  settingCheckbox(
    model,
    'KeepSignedIn',
    { label: ['Keep me signed in on this device'] },
    h,
  )

const descriptionDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  settingCheckbox(
    model,
    'BackupHistory',
    {
      label: ['Back up chat history'],
      description: ['Saved to your Drive every night. Media is not included.'],
    },
    h,
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid gap-4')],
    [
      settingCheckbox(model, 'Checked', { label: ['Checked'] }, h),
      settingCheckbox(
        model,
        'Indeterminate',
        { label: ['Indeterminate'], isIndeterminate: true },
        h,
      ),
      settingCheckbox(
        model,
        'Disabled',
        { label: ['Disabled'], isDisabled: true },
        h,
      ),
      settingCheckbox(
        model,
        'DisabledChecked',
        { label: ['Disabled and checked'], isDisabled: true },
        h,
      ),
      settingCheckbox(
        model,
        'ReadOnly',
        { label: ['Read-only'], isReadOnly: true },
        h,
      ),
    ],
  )

const chatCheckbox = (
  model: Model,
  chat: Chat,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('div')(
    chat,
    [],
    [
      Checkbox.view(
        {
          id: `checkbox-chat-${chat}`,
          isChecked: Array.contains(model.exportedChats, chat),
          onToggle: isChecked => Message.ToggledChat({ chat, isChecked }),
          label: [CHAT_LABELS[chat]],
        },
        h,
      ),
    ],
  )

const selectAllDemo = (model: Model, h: HtmlBuilder<Message>): Html => {
  const isEveryChatExported = model.exportedChats.length === CHATS.length
  const isSomeChatExported = Array.isReadonlyArrayNonEmpty(model.exportedChats)

  return h.div(
    [h.Class('grid gap-3')],
    [
      Checkbox.view(
        {
          id: 'checkbox-all-chats',
          isChecked: isEveryChatExported,
          isIndeterminate: isSomeChatExported && !isEveryChatExported,
          onToggle: isChecked => Message.ToggledAllChats({ isChecked }),
          label: ['Export chats'],
        },
        h,
      ),
      h.div(
        [h.Class('ml-6 grid gap-3')],
        Array.map(CHATS, chat => chatCheckbox(model, chat, h)),
      ),
    ],
  )
}

const permissionCheckbox = (
  model: Model,
  entry: PermissionEntry,
  h: HtmlBuilder<Message>,
): Html => {
  const needsDrafting =
    entry.permission === 'SendReplies' &&
    !Array.contains(model.allowedPermissions, 'DraftReplies')

  return h.keyed('div')(
    entry.permission,
    [],
    [
      Checkbox.view(
        {
          id: `checkbox-${entry.permission}`,
          isChecked: Array.contains(model.allowedPermissions, entry.permission),
          onToggle: isChecked =>
            Message.ToggledPermission({
              permission: entry.permission,
              isChecked,
            }),
          label: [entry.label],
          description: [entry.description],
          isDisabled: needsDrafting,
        },
        h,
      ),
    ],
  )
}

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Agent permissions'] }, h),
              Card.description(
                { children: ['What the agent may do without asking.'] },
                h,
              ),
              Card.action(
                {
                  children: [
                    Badge.view(
                      {
                        variant: 'secondary',
                        children: [
                          `${model.allowedPermissions.length} of ${PERMISSIONS.length}`,
                        ],
                      },
                      h,
                    ),
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'grid gap-4',
            children: Array.map(PERMISSIONS, entry =>
              permissionCheckbox(model, entry, h),
            ),
          },
          h,
        ),
      ],
    },
    h,
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Checkbox.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('description', () => descriptionDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('select-all', () => selectAllDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
