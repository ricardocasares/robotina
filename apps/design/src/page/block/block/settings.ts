import {
  Array,
  Duration,
  Effect,
  Equal,
  Match,
  Option,
  Schema,
  pipe,
} from 'effect'
import { Command, Dom, Submodel, Subscription, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import {
  Avatar,
  Button,
  Checkbox,
  Fieldset,
  Icon,
  Input,
  Label,
  Listbox,
  Nav,
  RadioGroup,
  Select,
  Separator,
  Slider,
  Switch,
  Textarea,
  Toast as ToastKit,
  Typography,
} from '@robotina/ui'

import type { BlockEntry } from '../../../catalogue'
import * as Sidebar from './sidebar'

export const meta: BlockEntry = {
  slug: 'settings',
  title: 'Settings',
  description:
    'A settings page with a section list, grouped fields and a save bar.',
}

// DOMAIN

const SettingsSection = Schema.Literals([
  'Profile',
  'Notifications',
  'Agent',
  'Privacy',
  'Devices',
])
type SettingsSection = typeof SettingsSection.Type

const SETTINGS_SECTIONS: ReadonlyArray<SettingsSection> =
  SettingsSection.literals

const NotificationKind = Schema.Literals([
  'Messages',
  'AgentReplies',
  'Devices',
])
type NotificationKind = typeof NotificationKind.Type

const AgentModel = Schema.Literals([
  'Qwen3 0.6B',
  'Gemma 3 1B',
  'SmolLM2 360M',
  'Llama 3.2 1B',
])
type AgentModel = typeof AgentModel.Type

const AGENT_MODELS: ReadonlyArray<AgentModel> = AgentModel.literals

const Tool = Schema.Literals([
  'Summarize chats',
  'Draft replies',
  'Search messages',
  'Transcribe voice notes',
])
type Tool = typeof Tool.Type

const TOOLS: ReadonlyArray<Tool> = Tool.literals

const LastSeen = Schema.Literals(['Everyone', 'My contacts', 'Nobody'])
type LastSeen = typeof LastSeen.Type

const LAST_SEEN_OPTIONS: ReadonlyArray<LastSeen> = LastSeen.literals

type LinkedDevice = Readonly<{ id: string; name: string; detail: string }>

const LINKED_DEVICES: ReadonlyArray<LinkedDevice> = [
  { id: 'macbook', name: 'MacBook Air', detail: 'Active 4 min ago' },
  { id: 'ipad', name: 'iPad mini', detail: 'Active 3 days ago' },
]

type SoundOption = Readonly<{ value: string; label: string }>

const SOUNDS: ReadonlyArray<SoundOption> = [
  { value: 'chime', label: 'Chime' },
  { value: 'pop', label: 'Pop' },
  { value: 'ripple', label: 'Ripple' },
  { value: 'silent', label: 'Silent' },
]

type AutonomyLevel = Readonly<{ name: string; outcome: string }>

const AUTONOMY_LEVELS: ReadonlyArray<AutonomyLevel> = [
  { name: 'Observe', outcome: 'Reads your chats and never writes.' },
  { name: 'Suggest', outcome: 'Shows ideas in the app. Nothing is drafted.' },
  { name: 'Draft', outcome: 'Writes replies and leaves them for you.' },
  { name: 'Ask first', outcome: 'Proposes replies and waits for a yes.' },
  { name: 'Autopilot', outcome: 'Replies on its own and tells you after.' },
]

const PORTRAIT_HUES: ReadonlyArray<number> = [140, 210, 20, 300]

const SAVED_TOAST_DURATION = Duration.seconds(4)

const ToastPayload = Schema.Struct({
  title: Schema.String,
  description: Schema.String,
})

export const SettingsToast = ToastKit.make(ToastPayload)

const ModelListbox = Listbox.create<AgentModel>()

const LastSeenGroup = RadioGroup.create<LastSeen>()

const Draft = Schema.Struct({
  name: Schema.String,
  about: Schema.String,
  portrait: Schema.Number,
  notifyMessages: Schema.Boolean,
  notifyAgentReplies: Schema.Boolean,
  notifyDevices: Schema.Boolean,
  sound: Schema.String,
  agentModel: AgentModel,
  autonomy: Schema.Number,
  tools: Schema.Array(Tool),
  lastSeen: LastSeen,
  linkedDeviceIds: Schema.Array(Schema.String),
})
type Draft = typeof Draft.Type

const SAVED_DRAFT: Draft = {
  name: 'Ricardo Alves',
  about: 'Hey there! I am using Robotina.',
  portrait: 0,
  notifyMessages: true,
  notifyAgentReplies: true,
  notifyDevices: false,
  sound: 'chime',
  agentModel: 'Qwen3 0.6B',
  autonomy: 3,
  tools: ['Summarize chats', 'Draft replies'],
  lastSeen: 'My contacts',
  linkedDeviceIds: ['macbook', 'ipad'],
}

const AUTONOMY_RANGE = {
  min: 0,
  max: AUTONOMY_LEVELS.length - 1,
  step: 1,
}

// MODEL

export const Model = Schema.Struct({
  shell: Sidebar.Model,
  section: SettingsSection,
  saved: Draft,
  draft: Draft,
  modelListbox: Listbox.Model,
  autonomySlider: Slider.Model,
  lastSeenGroup: RadioGroup.Model,
  toast: SettingsToast.Model,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  shell: Sidebar.init({
    id: 'settings-block',
    maybeSection: Option.some('Settings'),
  }),
  section: 'Profile',
  saved: SAVED_DRAFT,
  draft: SAVED_DRAFT,
  modelListbox: Listbox.init({
    id: 'settings-block-model',
    isAnimated: true,
  }),
  autonomySlider: Slider.init({
    id: 'settings-block-autonomy',
    ...AUTONOMY_RANGE,
  }),
  lastSeenGroup: RadioGroup.init({ id: 'settings-block-last-seen' }),
  toast: SettingsToast.init({
    id: 'settings-block-toast',
    defaultDuration: SAVED_TOAST_DURATION,
  }),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotShellMessage: { message: Sidebar.Message },
  ClickedSection: { section: SettingsSection },
  CompletedScrollToSection: {},
  UpdatedName: { value: Schema.String },
  UpdatedAbout: { value: Schema.String },
  ClickedChangePortrait: {},
  ToggledNotification: {
    notification: NotificationKind,
    isChecked: Schema.Boolean,
  },
  SelectedSound: { value: Schema.String },
  GotModelListboxMessage: { message: Listbox.Message },
  GotAutonomySliderMessage: { message: Slider.Message },
  ToggledTool: { tool: Tool, isChecked: Schema.Boolean },
  GotLastSeenGroupMessage: { message: RadioGroup.Message },
  ToggledLinkedDevice: { deviceId: Schema.String, isChecked: Schema.Boolean },
  ClickedDiscard: {},
  ClickedSave: {},
  // NOTE: the lint rule resolves `Child.Message` through an import, and this
  // Toast bundle is built right here from the payload Schema, so it cannot see
  // that the payload is a Submodel Message.
  // oxlint-disable-next-line foldkit/got-prefix-requires-submodel-payload
  GotToastMessage: { message: SettingsToast.Message },
})
export type Message = typeof Message.Type

// COMMAND

export const ScrollToSection = Command.define('ScrollToSection', {
  args: { selector: Schema.String },
  messages: [Message.CompletedScrollToSection],
  execute: ({ selector }) =>
    Dom.scrollIntoView(selector, { block: 'start' }).pipe(
      Effect.as(Message.CompletedScrollToSection()),
      Effect.catch(() => Effect.succeed(Message.CompletedScrollToSection())),
    ),
})

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

const sectionId = (section: SettingsSection): string =>
  `settings-block-${section.toLowerCase()}`

const isDirty = (model: Model): boolean =>
  !Equal.equals(model.draft, model.saved)

const modifyDraft = (model: Model, change: (draft: Draft) => Draft): Model =>
  modifyFields(model, { draft: change })

const inCatalogueOrder = <Value extends string>(
  catalogue: ReadonlyArray<Value>,
  current: ReadonlyArray<Value>,
  value: Value,
  isIncluded: boolean,
): ReadonlyArray<Value> =>
  Array.filter(catalogue, candidate =>
    candidate === value ? isIncluded : Array.contains(current, candidate),
  )

const withNotification = (
  draft: Draft,
  notification: NotificationKind,
  isChecked: boolean,
): Draft =>
  Match.value(notification).pipe(
    Match.withReturnType<Draft>(),
    Match.when('Messages', () =>
      modifyFields(draft, { notifyMessages: () => isChecked }),
    ),
    Match.when('AgentReplies', () =>
      modifyFields(draft, { notifyAgentReplies: () => isChecked }),
    ),
    Match.when('Devices', () =>
      modifyFields(draft, { notifyDevices: () => isChecked }),
    ),
    Match.exhaustive,
  )

const foldShell = Update.foldChild({
  update: Sidebar.update,
  read: (model: Model) => Option.some(model.shell),
  write: (model, nextShell) => modifyFields(model, { shell: () => nextShell }),
  toParentMessage: message => Message.GotShellMessage({ message }),
})

const foldModelListbox = Update.foldChild({
  update: ModelListbox.update,
  read: (model: Model) => Option.some(model.modelListbox),
  write: (model, nextModelListbox) =>
    modifyFields(model, { modelListbox: () => nextModelListbox }),
  toParentMessage: message => Message.GotModelListboxMessage({ message }),
  foldOutMessage: Listbox.OutMessage.match<
    Update.Step<Model, Message>,
    Listbox.OutMessage<AgentModel>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyDraft(model, draft =>
          modifyFields(draft, { agentModel: () => value }),
        ),
      }),
  }),
})

const foldAutonomySlider = Update.foldChild({
  update: Slider.update,
  read: (model: Model) => Option.some(model.autonomySlider),
  write: (model, nextAutonomySlider) =>
    modifyFields(model, { autonomySlider: () => nextAutonomySlider }),
  toParentMessage: message => Message.GotAutonomySliderMessage({ message }),
  foldOutMessage: Slider.OutMessage.match<Update.Step<Model, Message>>({
    ChangedValue:
      ({ value }) =>
      model => ({
        model: modifyDraft(model, draft =>
          modifyFields(draft, { autonomy: () => value }),
        ),
      }),
  }),
})

const foldLastSeenGroup = Update.foldChild({
  update: LastSeenGroup.update,
  read: (model: Model) => Option.some(model.lastSeenGroup),
  write: (model, nextLastSeenGroup) =>
    modifyFields(model, { lastSeenGroup: () => nextLastSeenGroup }),
  toParentMessage: message => Message.GotLastSeenGroupMessage({ message }),
  foldOutMessage: RadioGroup.OutMessage.match<
    Update.Step<Model, Message>,
    RadioGroup.OutMessage<LastSeen>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyDraft(model, draft =>
          modifyFields(draft, { lastSeen: () => value }),
        ),
      }),
  }),
})

const toastFold = {
  read: (model: Model) => Option.some(model.toast),
  write: (model: Model, nextToast: typeof SettingsToast.Model.Type): Model =>
    modifyFields(model, { toast: () => nextToast }),
  toParentMessage: (message: typeof SettingsToast.Message.Type): Message =>
    Message.GotToastMessage({ message }),
  foldOutMessage: SettingsToast.OutMessage.match<Update.Step<Model, Message>>({
    DismissedToast: () => stepModel => ({ model: stepModel }),
  }),
}

const foldToast = Update.foldChild({
  update: SettingsToast.update,
  ...toastFold,
})

const foldToastShow = Update.foldChild({
  update: SettingsToast.show,
  ...toastFold,
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotShellMessage: ({ message: shellMessage }) =>
      foldShell(model, shellMessage),

    ClickedSection: ({ section }) => ({
      model: modifyFields(model, { section: () => section }),
      commands: [ScrollToSection({ selector: `#${sectionId(section)}` })],
    }),

    CompletedScrollToSection: () => ({ model }),

    UpdatedName: ({ value }) => ({
      model: modifyDraft(model, draft =>
        modifyFields(draft, { name: () => value }),
      ),
    }),

    UpdatedAbout: ({ value }) => ({
      model: modifyDraft(model, draft =>
        modifyFields(draft, { about: () => value }),
      ),
    }),

    ClickedChangePortrait: () => ({
      model: modifyDraft(model, draft =>
        modifyFields(draft, {
          portrait: portrait => (portrait + 1) % PORTRAIT_HUES.length,
        }),
      ),
    }),

    ToggledNotification: ({ notification, isChecked }) => ({
      model: modifyDraft(model, draft =>
        withNotification(draft, notification, isChecked),
      ),
    }),

    SelectedSound: ({ value }) => ({
      model: modifyDraft(model, draft =>
        modifyFields(draft, { sound: () => value }),
      ),
    }),

    GotModelListboxMessage: ({ message: listboxMessage }) =>
      foldModelListbox(model, listboxMessage),

    GotAutonomySliderMessage: ({ message: sliderMessage }) =>
      foldAutonomySlider(model, sliderMessage),

    ToggledTool: ({ tool, isChecked }) => ({
      model: modifyDraft(model, draft =>
        modifyFields(draft, {
          tools: tools => inCatalogueOrder(TOOLS, tools, tool, isChecked),
        }),
      ),
    }),

    GotLastSeenGroupMessage: ({ message: radioGroupMessage }) =>
      foldLastSeenGroup(model, radioGroupMessage),

    ToggledLinkedDevice: ({ deviceId, isChecked }) => ({
      model: modifyDraft(model, draft =>
        modifyFields(draft, {
          linkedDeviceIds: deviceIds =>
            inCatalogueOrder(
              Array.map(LINKED_DEVICES, device => device.id),
              deviceIds,
              deviceId,
              isChecked,
            ),
        }),
      ),
    }),

    ClickedDiscard: () => ({
      model: modifyFields(model, { draft: () => model.saved }),
    }),

    ClickedSave: () =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, { saved: () => stepModel.draft }),
        }),
        stepModel =>
          foldToastShow(stepModel, {
            variant: 'Success',
            payload: {
              title: 'Settings saved',
              description: 'Your changes are on all your devices.',
            },
          }),
      ]),

    GotToastMessage: ({ message: toastMessage }) =>
      foldToast(model, toastMessage),
  })

// SUBSCRIPTIONS

export const subscriptions = Subscription.aggregate<Model, Message>()(
  Subscription.lift({
    'autonomy-pointer': Slider.subscriptions.dragPointer,
    'autonomy-escape': Slider.subscriptions.dragEscape,
  })<Model, Message>({
    read: model => Option.some(model.autonomySlider),
    toParentMessage: message => Message.GotAutonomySliderMessage({ message }),
  }),
)

// VIEW

const initialsOf = (name: string): string =>
  pipe(
    name.split(' '),
    Array.take(2),
    Array.map(word => word.charAt(0)),
    Array.join(''),
  )

const portraitOf = (portrait: number): string => {
  const hue = Option.getOrElse(Array.get(PORTRAIT_HUES, portrait), () => 140)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue} 55% 62%)"/><circle cx="32" cy="25" r="11" fill="hsl(${hue} 55% 92%)"/><path d="M10 64c2-15 12-22 22-22s20 7 22 22z" fill="hsl(${hue} 55% 92%)"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const sectionIcon = (section: SettingsSection): Html =>
  Match.value(section).pipe(
    Match.withReturnType<Html>(),
    Match.when('Profile', () => Icon.user('')),
    Match.when('Notifications', () => Icon.bell('')),
    Match.when('Agent', () => Icon.bot('')),
    Match.when('Privacy', () => Icon.shield('')),
    Match.when('Devices', () => Icon.smartphone('')),
    Match.exhaustive,
  )

const sectionNav = (model: Model, h: HtmlBuilder<Message>): Html =>
  Nav.view<Message, SettingsSection>(
    {
      items: SETTINGS_SECTIONS,
      ariaLabel: 'Settings sections',
      orientation: 'vertical',
      toHref: section => `#${sectionId(section)}`,
      isItemCurrent: section => section === model.section,
      itemToContent: section => [section],
      itemToIcon: sectionIcon,
      itemToAttributes: section => [
        h.OnClick(Message.ClickedSection({ section })),
      ],
    },
    h,
  )

const profileFieldset = (model: Model, h: HtmlBuilder<Message>): Html =>
  Fieldset.view(
    {
      id: sectionId('Profile'),
      legend: ['Profile'],
      description: ['How you appear to the people you message.'],
      children: [
        Fieldset.group(
          {
            children: [
              h.div(
                [h.Class('flex items-center gap-3')],
                [
                  Avatar.view(
                    {
                      alt: 'Your photo',
                      size: 'lg',
                      maybeSrc: Option.some(portraitOf(model.draft.portrait)),
                      fallback: [initialsOf(model.draft.name)],
                    },
                    h,
                  ),
                  Button.view(
                    {
                      onClick: Message.ClickedChangePortrait(),
                      variant: 'outline',
                      children: ['Change'],
                    },
                    h,
                  ),
                ],
              ),
              Input.view(
                {
                  id: 'settings-block-name',
                  value: model.draft.name,
                  onInput: value => Message.UpdatedName({ value }),
                  label: ['Name'],
                },
                h,
              ),
              Textarea.view(
                {
                  id: 'settings-block-about',
                  value: model.draft.about,
                  onInput: value => Message.UpdatedAbout({ value }),
                  label: ['About'],
                  description: ['Shown under your name in chats.'],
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

const notificationSwitch = (
  notification: NotificationKind,
  isChecked: boolean,
  label: string,
  description: string,
  h: HtmlBuilder<Message>,
): Html =>
  Switch.view(
    {
      id: `settings-block-notify-${notification.toLowerCase()}`,
      isChecked,
      onToggle: isChecked =>
        Message.ToggledNotification({ notification, isChecked }),
      label: [label],
      description: [description],
    },
    h,
  )

const notificationsFieldset = (model: Model, h: HtmlBuilder<Message>): Html =>
  Fieldset.view(
    {
      id: sectionId('Notifications'),
      legend: ['Notifications'],
      description: ['Choose what is allowed to interrupt you.'],
      children: [
        Fieldset.group(
          {
            children: [
              notificationSwitch(
                'Messages',
                model.draft.notifyMessages,
                'New messages',
                'A banner and a sound for every chat that is not muted.',
                h,
              ),
              notificationSwitch(
                'AgentReplies',
                model.draft.notifyAgentReplies,
                'Agent replies',
                'Tell me when the agent answers for me.',
                h,
              ),
              notificationSwitch(
                'Devices',
                model.draft.notifyDevices,
                'Device alerts',
                'Tell me when a device links or unlinks.',
                h,
              ),
              Select.view(
                {
                  id: 'settings-block-sound',
                  value: model.draft.sound,
                  onChange: value => Message.SelectedSound({ value }),
                  isDisabled: !model.draft.notifyMessages,
                  label: ['Notification sound'],
                  children: Array.map(SOUNDS, sound =>
                    Select.option(
                      { value: sound.value, children: [sound.label] },
                      h,
                    ),
                  ),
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

const autonomyLevel = (value: number): Option.Option<AutonomyLevel> =>
  Array.get(AUTONOMY_LEVELS, value)

const autonomyName = (value: number): string =>
  Option.match(autonomyLevel(value), {
    onNone: () => String(value),
    onSome: ({ name }) => name,
  })

const autonomyOutcome = (value: number): string =>
  Option.match(autonomyLevel(value), {
    onNone: () => '',
    onSome: ({ outcome }) => outcome,
  })

const modelField = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid gap-2')],
    [
      Label.view(
        {
          attributes: [h.For(Listbox.buttonId(model.modelListbox.id))],
          children: ['Model'],
        },
        h,
      ),
      h.submodel({
        slotId: 'model',
        model: model.modelListbox,
        view: ModelListbox.view,
        viewInputs: {
          items: AGENT_MODELS,
          maybeSelectedValue: Option.some(model.draft.agentModel),
          maybeButtonContent: Option.some(h.span([], [model.draft.agentModel])),
          itemToContent: agentModel => h.span([], [agentModel]),
          className: 'w-full',
          buttonClassName: 'w-full',
        },
        toParentMessage: message => Message.GotModelListboxMessage({ message }),
      }),
    ],
  )

const autonomyField = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid gap-2')],
    [
      h.submodel({
        slotId: 'autonomy',
        model: model.autonomySlider,
        view: Slider.view,
        viewInputs: {
          value: model.draft.autonomy,
          label: ['Autonomy'],
          valueLabel: [autonomyName(model.draft.autonomy)],
          formatValue: autonomyName,
        },
        toParentMessage: message =>
          Message.GotAutonomySliderMessage({ message }),
      }),
      h.p(
        [h.Class('text-xs/relaxed text-muted-foreground')],
        [autonomyOutcome(model.draft.autonomy)],
      ),
    ],
  )

const toolsFieldset = (model: Model, h: HtmlBuilder<Message>): Html =>
  Fieldset.view(
    {
      id: 'settings-block-tools',
      variant: 'label',
      legend: ['Tools'],
      children: [
        Fieldset.group(
          {
            className: 'gap-3',
            children: Array.map(TOOLS, (tool, index) =>
              Checkbox.view(
                {
                  id: `settings-block-tool-${index}`,
                  isChecked: Array.contains(model.draft.tools, tool),
                  onToggle: isChecked =>
                    Message.ToggledTool({ tool, isChecked }),
                  label: [tool],
                },
                h,
              ),
            ),
          },
          h,
        ),
      ],
    },
    h,
  )

const agentFieldset = (model: Model, h: HtmlBuilder<Message>): Html =>
  Fieldset.view(
    {
      id: sectionId('Agent'),
      legend: ['Agent'],
      description: ['Pick a model and how far it goes before it asks you.'],
      children: [
        Fieldset.group(
          {
            children: [
              modelField(model, h),
              autonomyField(model, h),
              toolsFieldset(model, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const privacyFieldset = (model: Model, h: HtmlBuilder<Message>): Html =>
  Fieldset.view(
    {
      id: sectionId('Privacy'),
      legend: ['Privacy'],
      description: ['Who can see when you were last online.'],
      children: [
        h.submodel({
          slotId: 'last-seen',
          model: model.lastSeenGroup,
          view: LastSeenGroup.view,
          viewInputs: {
            options: LAST_SEEN_OPTIONS,
            selectedValue: Option.some(model.draft.lastSeen),
            ariaLabel: 'Who can see my last seen',
            optionToLabel: lastSeen => [lastSeen],
          },
          toParentMessage: message =>
            Message.GotLastSeenGroupMessage({ message }),
        }),
      ],
    },
    h,
  )

const devicesFieldset = (model: Model, h: HtmlBuilder<Message>): Html =>
  Fieldset.view(
    {
      id: sectionId('Devices'),
      legend: ['Devices'],
      description: ['Linked devices can read and answer your chats.'],
      children: [
        Fieldset.group(
          {
            children: Array.map(LINKED_DEVICES, device =>
              Switch.view(
                {
                  id: `settings-block-device-${device.id}`,
                  isChecked: Array.contains(
                    model.draft.linkedDeviceIds,
                    device.id,
                  ),
                  onToggle: isChecked =>
                    Message.ToggledLinkedDevice({
                      deviceId: device.id,
                      isChecked,
                    }),
                  label: [device.name],
                  description: [device.detail],
                },
                h,
              ),
            ),
          },
          h,
        ),
      ],
    },
    h,
  )

const form = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex min-w-0 max-w-xl flex-col gap-6')],
    Array.flatMap(
      [
        profileFieldset(model, h),
        notificationsFieldset(model, h),
        agentFieldset(model, h),
        privacyFieldset(model, h),
        devicesFieldset(model, h),
      ],
      (fieldset, index): ReadonlyArray<Html> =>
        index === 0 ? [fieldset] : [Separator.view({}, h), fieldset],
    ),
  )

const saveBar = (model: Model, h: HtmlBuilder<Message>): Html =>
  isDirty(model)
    ? h.div(
        [
          h.Role('region'),
          h.AriaLabel('Unsaved changes'),
          h.Class(
            'sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur',
          ),
        ],
        [
          h.p(
            [h.Class('text-xs/relaxed text-muted-foreground')],
            ['You have unsaved changes.'],
          ),
          h.div(
            [h.Class('flex items-center gap-2')],
            [
              Button.view(
                {
                  onClick: Message.ClickedDiscard(),
                  variant: 'ghost',
                  children: ['Discard'],
                },
                h,
              ),
              Button.view(
                {
                  onClick: Message.ClickedSave(),
                  children: ['Save changes'],
                },
                h,
              ),
            ],
          ),
        ],
      )
    : h.empty

const toastStack = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: 'toast',
    model: model.toast,
    view: SettingsToast.view,
    viewInputs: {
      position: 'BottomRight',
      ariaLabel: 'Notifications',
      entryToContent: entry => ({
        title: [entry.payload.title],
        description: [entry.payload.description],
      }),
    },
    toParentMessage: message => Message.GotToastMessage({ message }),
  })

const content = (
  model: Model,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.div(
    [h.Class('@container flex min-h-full flex-col')],
    [
      h.div(
        [h.Class('flex flex-1 flex-col gap-6 p-4')],
        [
          h.div(
            [h.Class('flex flex-col gap-1')],
            [
              h.h1([h.Class(Typography.h4)], ['Settings']),
              h.p(
                [h.Class(Typography.muted)],
                ['Manage your profile, notifications and agent.'],
              ),
            ],
          ),
          h.div(
            [
              h.Class(
                'grid items-start gap-6 @3xl:grid-cols-[11rem_minmax(0,1fr)]',
              ),
            ],
            [sectionNav(model, h), form(model, h)],
          ),
        ],
      ),
      saveBar(model, h),
      toastStack(model, h),
    ],
  ),
]

export const view = Submodel.defineView<Model, Message>((model, h) =>
  h.submodel({
    slotId: 'shell',
    model: model.shell,
    view: Sidebar.view,
    viewInputs: {
      trail: [{ label: 'Settings', href: '#nav-settings' }],
      page: model.section,
      toContent: () => content(model, h),
    },
    toParentMessage: message => Message.GotShellMessage({ message }),
  }),
)
