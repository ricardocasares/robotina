import { Array, Match, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Card, Switch } from '@whatsabi/ui'

// MODEL

const Setting = Schema.Literals([
  'ReadReceipts',
  'OnlineStatus',
  'LastSeen',
  'LinkPreviews',
  'Checked',
  'Disabled',
  'DisabledChecked',
  'ReadOnly',
  'MuteAll',
  'MessagePreviews',
  'TypingIndicators',
])
type Setting = typeof Setting.Type

export const Model = Schema.Struct({
  enabledSettings: Schema.Array(Setting),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  enabledSettings: [
    'ReadReceipts',
    'OnlineStatus',
    'LastSeen',
    'Checked',
    'DisabledChecked',
    'ReadOnly',
    'MessagePreviews',
    'TypingIndicators',
  ],
})

// MESSAGE

export const Message = defineMessageUnion({
  ToggledSetting: { setting: Setting, isChecked: Schema.Boolean },
})
export type Message = typeof Message.Type

// UPDATE

const withSetting = (
  settings: ReadonlyArray<Setting>,
  setting: Setting,
  isEnabled: boolean,
): ReadonlyArray<Setting> => {
  if (!isEnabled) {
    return Array.filter(settings, enabled => enabled !== setting)
  } else if (Array.contains(settings, setting)) {
    return settings
  } else {
    return Array.append(settings, setting)
  }
}

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledSetting: ({ setting, isChecked }) => ({
      model: modifyFields(model, {
        enabledSettings: settings => withSetting(settings, setting, isChecked),
      }),
    }),
  })

// VIEW

const isEnabled = (model: Model, setting: Setting): boolean =>
  Array.contains(model.enabledSettings, setting)

type SwitchOptions = Omit<
  Switch.ViewConfig<Message>,
  'id' | 'isChecked' | 'onToggle'
>

const settingSwitch = (
  model: Model,
  setting: Setting,
  options: SwitchOptions,
  h: HtmlBuilder<Message>,
): Html =>
  Switch.view(
    {
      id: `switch-${setting}`,
      isChecked: isEnabled(model, setting),
      onToggle: isChecked => Message.ToggledSetting({ setting, isChecked }),
      ...options,
    },
    h,
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  settingSwitch(model, 'ReadReceipts', { label: ['Read receipts'] }, h)

const sizesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid gap-4')],
    [
      settingSwitch(
        model,
        'OnlineStatus',
        { label: ['Show online status'], size: 'default' },
        h,
      ),
      settingSwitch(
        model,
        'LastSeen',
        { label: ['Show last seen'], size: 'sm' },
        h,
      ),
    ],
  )

const descriptionDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  settingSwitch(
    model,
    'LinkPreviews',
    {
      label: ['Link previews'],
      description: ['Fetch a title and an image when someone sends a link.'],
    },
    h,
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid gap-4')],
    [
      settingSwitch(model, 'Checked', { label: ['Checked'] }, h),
      settingSwitch(
        model,
        'Disabled',
        { label: ['Disabled'], isDisabled: true },
        h,
      ),
      settingSwitch(
        model,
        'DisabledChecked',
        { label: ['Disabled and checked'], isDisabled: true },
        h,
      ),
      settingSwitch(
        model,
        'ReadOnly',
        { label: ['Read-only'], isReadOnly: true },
        h,
      ),
    ],
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html => {
  const isMutedAll = isEnabled(model, 'MuteAll')

  return Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Notifications'] }, h),
              Card.description(
                { children: ['Choose what is allowed to interrupt you.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'grid gap-4',
            children: [
              settingSwitch(
                model,
                'MuteAll',
                {
                  label: ['Mute everything'],
                  description: [
                    'Silence every chat and the agent until you turn this off.',
                  ],
                },
                h,
              ),
              settingSwitch(
                model,
                'MessagePreviews',
                {
                  label: ['Message previews'],
                  description: ['Show the first line of a message.'],
                  isDisabled: isMutedAll,
                },
                h,
              ),
              settingSwitch(
                model,
                'TypingIndicators',
                {
                  label: ['Typing indicators'],
                  description: ['Let people see when the agent is writing.'],
                  isDisabled: isMutedAll,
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
  )
}

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Switch.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('sizes', () => sizesDemo(model, h)),
      Match.when('description', () => descriptionDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
