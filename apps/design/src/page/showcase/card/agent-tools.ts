import { Array, Option, Schema } from 'effect'
import { Submodel, Subscription, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Badge, Card, Slider, Switch, Toggle } from '@robotina/ui'

// DOMAIN

type AutonomyLevel = Readonly<{ name: string; outcome: string }>

const AUTONOMY_LEVELS: ReadonlyArray<AutonomyLevel> = [
  {
    name: 'Ask first',
    outcome: 'Drafts everything and waits for your yes on each action.',
  },
  {
    name: 'Ask for risky actions',
    outcome: 'Reads and searches on its own. Asks before it sends.',
  },
  {
    name: 'Act freely',
    outcome: 'Uses every tool you turned on and tells you after.',
  },
]

const LOWEST_AUTONOMY = 0

const DEFAULT_AUTONOMY = 1

const autonomyRange = {
  min: LOWEST_AUTONOMY,
  max: AUTONOMY_LEVELS.length - 1,
  step: 1,
}

const levelAt = (value: number): Option.Option<AutonomyLevel> =>
  Array.get(AUTONOMY_LEVELS, value)

const levelName = (value: number): string =>
  Option.match(levelAt(value), {
    onNone: () => `${value}`,
    onSome: ({ name }) => name,
  })

const levelOutcome = (value: number): string =>
  Option.match(levelAt(value), {
    onNone: () => '',
    onSome: ({ outcome }) => outcome,
  })

const Tool = Schema.Literals([
  'ReadContacts',
  'SendMessages',
  'ScheduleMessages',
  'WebSearch',
])
type Tool = typeof Tool.Type

type ToolEntry = Readonly<{
  tool: Tool
  label: string
  description: string
  isSendRelated: boolean
}>

const TOOLS: ReadonlyArray<ToolEntry> = [
  {
    tool: 'ReadContacts',
    label: 'Read contacts',
    description: 'Look up names and numbers to find the right chat.',
    isSendRelated: false,
  },
  {
    tool: 'SendMessages',
    label: 'Send messages',
    description: 'Reply in a chat without opening it first.',
    isSendRelated: true,
  },
  {
    tool: 'ScheduleMessages',
    label: 'Schedule messages',
    description: 'Queue a message to go out later.',
    isSendRelated: true,
  },
  {
    tool: 'WebSearch',
    label: 'Web search',
    description: 'Look things up online when a chat asks for it.',
    isSendRelated: false,
  },
]

const LOCKED_DESCRIPTION = 'Unavailable while the agent asks first.'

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
  autonomySlider: Slider.Model,
  autonomy: Schema.Number,
  enabledTools: Schema.Array(Tool),
  isDryRun: Schema.Boolean,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  autonomySlider: Slider.init({ id: 'agent-tools-autonomy', ...autonomyRange }),
  autonomy: Slider.snapAndClamp(
    DEFAULT_AUTONOMY,
    autonomyRange.min,
    autonomyRange.max,
    autonomyRange.step,
  ),
  enabledTools: ['ReadContacts', 'SendMessages', 'WebSearch'],
  isDryRun: false,
})

// MESSAGE

export const Message = defineMessageUnion({
  GotAutonomySliderMessage: { message: Slider.Message },
  ToggledTool: { tool: Tool, isChecked: Schema.Boolean },
  ToggledDryRun: { isPressed: Schema.Boolean },
})
export type Message = typeof Message.Type

// UPDATE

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
        model: modifyFields(model, { autonomy: () => value }),
      }),
  }),
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotAutonomySliderMessage: ({ message }) =>
      foldAutonomySlider(model, message),

    ToggledTool: ({ tool, isChecked }) => ({
      model: modifyFields(model, {
        enabledTools: tools => withMember(tools, tool, isChecked),
      }),
    }),

    ToggledDryRun: ({ isPressed }) => ({
      model: modifyFields(model, { isDryRun: () => isPressed }),
    }),
  })

// SUBSCRIPTIONS

export const subscriptions = Subscription.aggregate<Model, Message>()(
  Subscription.lift({
    pointer: Slider.subscriptions.dragPointer,
    escape: Slider.subscriptions.dragEscape,
  })<Model, Message>({
    read: model => Option.some(model.autonomySlider),
    toParentMessage: message => Message.GotAutonomySliderMessage({ message }),
  }),
)

// VIEW

const isToolLocked = (model: Model, entry: ToolEntry): boolean =>
  entry.isSendRelated && model.autonomy === LOWEST_AUTONOMY

const isToolOn = (model: Model, entry: ToolEntry): boolean =>
  Array.contains(model.enabledTools, entry.tool) && !isToolLocked(model, entry)

const toolSwitch = (
  model: Model,
  entry: ToolEntry,
  h: HtmlBuilder<Message>,
): Html => {
  const isLocked = isToolLocked(model, entry)

  return h.keyed('div')(
    entry.tool,
    [],
    [
      Switch.view(
        {
          id: `agent-tools-${entry.tool}`,
          isChecked: isToolOn(model, entry),
          onToggle: isChecked =>
            Message.ToggledTool({ tool: entry.tool, isChecked }),
          isDisabled: isLocked,
          label: [entry.label],
          description: [isLocked ? LOCKED_DESCRIPTION : entry.description],
        },
        h,
      ),
    ],
  )
}

const dryRunCaption = (isDryRun: boolean): string =>
  isDryRun
    ? 'Nothing is sent. The agent only logs what it would do.'
    : 'Off: the agent acts for real.'

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      className: 'w-full',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Agent tools'] }, h),
              Card.description(
                { children: ['Choose what the agent may call on its own.'] },
                h,
              ),
              Card.action(
                {
                  children: [
                    Badge.view(
                      {
                        variant: 'secondary',
                        children: [
                          `${Array.filter(TOOLS, entry => isToolOn(model, entry)).length} of ${TOOLS.length} on`,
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
            className: 'flex flex-col gap-4',
            children: [
              h.div(
                [h.Class('grid gap-2')],
                [
                  h.submodel({
                    slotId: 'agent-tools-autonomy',
                    model: model.autonomySlider,
                    view: Slider.view,
                    viewInputs: {
                      value: model.autonomy,
                      label: ['Autonomy'],
                      valueLabel: [levelName(model.autonomy)],
                      formatValue: levelName,
                    },
                    toParentMessage: message =>
                      Message.GotAutonomySliderMessage({ message }),
                  }),
                  h.p(
                    [h.Class('text-xs/relaxed text-muted-foreground')],
                    [levelOutcome(model.autonomy)],
                  ),
                ],
              ),
              h.div(
                [h.Class('flex flex-col gap-4')],
                Array.map(TOOLS, entry => toolSwitch(model, entry, h)),
              ),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'justify-between gap-3',
            children: [
              h.p(
                [
                  h.Class(
                    'min-w-0 flex-1 text-xs/relaxed text-muted-foreground',
                  ),
                ],
                [dryRunCaption(model.isDryRun)],
              ),
              Toggle.view(
                {
                  isPressed: model.isDryRun,
                  onToggle: isPressed => Message.ToggledDryRun({ isPressed }),
                  variant: 'outline',
                  children: ['Dry run'],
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
