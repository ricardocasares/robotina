import { Array, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Badge,
  Button,
  Card,
  Checkbox,
  Fieldset,
  Icon,
  Select,
  Separator,
  Switch,
} from '@robotina/ui'

// DOMAIN

const Interruption = Schema.Literals([
  'Mentions',
  'DirectMessages',
  'GroupMessages',
  'Calls',
])
type Interruption = typeof Interruption.Type

type InterruptionEntry = Readonly<{
  interruption: Interruption
  label: string
  description: string
}>

const INTERRUPTIONS: ReadonlyArray<InterruptionEntry> = [
  {
    interruption: 'Mentions',
    label: 'Mentions',
    description: 'Someone writes your name in a group.',
  },
  {
    interruption: 'DirectMessages',
    label: 'Direct messages',
    description: 'Anything sent to you in a one-to-one chat.',
  },
  {
    interruption: 'GroupMessages',
    label: 'Group messages',
    description: 'Every message in the groups you have not muted.',
  },
  {
    interruption: 'Calls',
    label: 'Calls',
    description: 'Incoming voice and video calls.',
  },
]

const HOURS: ReadonlyArray<string> = Array.makeBy(
  24,
  hour => `${hour < 10 ? '0' : ''}${hour}:00`,
)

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

const SaveStatus = defineTaggedUnion({
  Unsaved: {},
  Saved: {},
})
type SaveStatus = typeof SaveStatus.Type

// MODEL

export const Model = Schema.Struct({
  interruptions: Schema.Array(Interruption),
  isQuietHoursOn: Schema.Boolean,
  quietFrom: Schema.String,
  quietTo: Schema.String,
  isSoundOn: Schema.Boolean,
  saveStatus: SaveStatus,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  interruptions: ['Mentions', 'DirectMessages', 'Calls'],
  isQuietHoursOn: false,
  quietFrom: '22:00',
  quietTo: '07:00',
  isSoundOn: true,
  saveStatus: SaveStatus.Unsaved(),
})

// MESSAGE

export const Message = defineMessageUnion({
  ToggledInterruption: {
    interruption: Interruption,
    isChecked: Schema.Boolean,
  },
  ToggledQuietHours: { isChecked: Schema.Boolean },
  SelectedQuietFrom: { value: Schema.String },
  SelectedQuietTo: { value: Schema.String },
  ToggledSound: { isChecked: Schema.Boolean },
  ClickedSave: {},
  ClickedReset: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledInterruption: ({ interruption, isChecked }) => ({
      model: modifyFields(model, {
        interruptions: interruptions =>
          withMember(interruptions, interruption, isChecked),
        saveStatus: () => SaveStatus.Unsaved(),
      }),
    }),

    ToggledQuietHours: ({ isChecked }) => ({
      model: modifyFields(model, {
        isQuietHoursOn: () => isChecked,
        saveStatus: () => SaveStatus.Unsaved(),
      }),
    }),

    SelectedQuietFrom: ({ value }) => ({
      model: modifyFields(model, {
        quietFrom: () => value,
        saveStatus: () => SaveStatus.Unsaved(),
      }),
    }),

    SelectedQuietTo: ({ value }) => ({
      model: modifyFields(model, {
        quietTo: () => value,
        saveStatus: () => SaveStatus.Unsaved(),
      }),
    }),

    ToggledSound: ({ isChecked }) => ({
      model: modifyFields(model, {
        isSoundOn: () => isChecked,
        saveStatus: () => SaveStatus.Unsaved(),
      }),
    }),

    ClickedSave: () => ({
      model: modifyFields(model, { saveStatus: () => SaveStatus.Saved() }),
    }),

    ClickedReset: () => ({ model: init() }),
  })

// VIEW

const hourOptions = (h: HtmlBuilder<Message>): ReadonlyArray<Html> =>
  Array.map(HOURS, hour => Select.option({ value: hour, children: [hour] }, h))

const interruptionCheckbox = (
  model: Model,
  entry: InterruptionEntry,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('div')(
    entry.interruption,
    [],
    [
      Checkbox.view(
        {
          id: `notification-preferences-${entry.interruption}`,
          isChecked: Array.contains(model.interruptions, entry.interruption),
          onToggle: isChecked =>
            Message.ToggledInterruption({
              interruption: entry.interruption,
              isChecked,
            }),
          label: [entry.label],
          description: [entry.description],
        },
        h,
      ),
    ],
  )

const interruptionsFieldset = (model: Model, h: HtmlBuilder<Message>): Html =>
  Fieldset.view(
    {
      id: 'notification-preferences-interruptions',
      legend: ['Interrupt me for'],
      children: [
        Fieldset.group(
          {
            className: 'gap-3',
            children: Array.map(INTERRUPTIONS, entry =>
              interruptionCheckbox(model, entry, h),
            ),
          },
          h,
        ),
      ],
    },
    h,
  )

const quietHours = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col gap-3')],
    [
      Switch.view(
        {
          id: 'notification-preferences-quiet-hours',
          isChecked: model.isQuietHoursOn,
          onToggle: isChecked => Message.ToggledQuietHours({ isChecked }),
          label: ['Quiet hours'],
          description: ['Hold everything except calls between two times.'],
        },
        h,
      ),
      h.div(
        [h.Class('grid grid-cols-2 gap-3')],
        [
          Select.view(
            {
              id: 'notification-preferences-quiet-from',
              value: model.quietFrom,
              onChange: value => Message.SelectedQuietFrom({ value }),
              isDisabled: !model.isQuietHoursOn,
              label: ['From'],
              children: hourOptions(h),
            },
            h,
          ),
          Select.view(
            {
              id: 'notification-preferences-quiet-to',
              value: model.quietTo,
              onChange: value => Message.SelectedQuietTo({ value }),
              isDisabled: !model.isQuietHoursOn,
              label: ['To'],
              children: hourOptions(h),
            },
            h,
          ),
        ],
      ),
    ],
  )

const savedBadge = (saveStatus: SaveStatus, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Role('status'), h.Class('mr-auto')],
    [
      SaveStatus.match(saveStatus, {
        Unsaved: () => h.empty,
        Saved: () =>
          Badge.view(
            { variant: 'secondary', children: [Icon.check(''), 'Saved'] },
            h,
          ),
      }),
    ],
  )

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      className: 'w-full',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Notification preferences'] }, h),
              Card.description(
                {
                  children: ['Choose what the agent may interrupt you with.'],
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
              interruptionsFieldset(model, h),
              Separator.view({}, h),
              quietHours(model, h),
              Separator.view({}, h),
              Switch.view(
                {
                  id: 'notification-preferences-sound',
                  isChecked: model.isSoundOn,
                  onToggle: isChecked => Message.ToggledSound({ isChecked }),
                  label: ['Sound'],
                  description: ['Play a tone when a notification arrives.'],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'gap-2',
            children: [
              savedBadge(model.saveStatus, h),
              Button.view(
                {
                  variant: 'ghost',
                  onClick: Message.ClickedReset(),
                  children: ['Reset'],
                },
                h,
              ),
              Button.view(
                {
                  onClick: Message.ClickedSave(),
                  isDisabled: SaveStatus.match(model.saveStatus, {
                    Unsaved: () => false,
                    Saved: () => true,
                  }),
                  children: ['Save'],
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
)
