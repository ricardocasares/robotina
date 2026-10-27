import { Array, Match, Option, Record, Schema, pipe } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Card, RadioGroup } from '@whatsabi/ui'

// DOMAIN

const LAST_SEEN_OPTIONS: ReadonlyArray<string> = [
  'Everyone',
  'My contacts',
  'Nobody',
]

const FONT_SIZES: ReadonlyArray<string> = ['Small', 'Medium', 'Large']

const REPLY_MODES: ReadonlyArray<string> = [
  'Draft only',
  'Ask first',
  'Send automatically',
]

const REPLY_MODE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  'Draft only': 'The agent writes a reply and leaves it for you.',
  'Ask first': 'The agent proposes a reply and waits for your approval.',
  'Send automatically': 'The agent replies on its own and tells you after.',
}

const REPLY_MODE_OUTCOMES: Readonly<Record<string, string>> = {
  'Draft only': 'Nothing is sent unless you send it yourself.',
  'Ask first': 'Each reply waits for your approval.',
  'Send automatically': 'Replies go out as soon as the agent writes them.',
}

const labelOf = (value: string): ReadonlyArray<string> => [value]

const replyModeDescription = (
  value: string,
): ReadonlyArray<string> | undefined =>
  Option.match(Record.get(REPLY_MODE_DESCRIPTIONS, value), {
    onNone: () => undefined,
    onSome: description => [description],
  })

// MODEL

const Group = Schema.Struct({
  radioGroup: RadioGroup.Model,
  maybeSelectedValue: Schema.Option(Schema.String),
})
type Group = typeof Group.Type

export const Model = Schema.Struct({ groups: Schema.Array(Group) })
export type Model = typeof Model.Type

const makeGroup = (id: string, selectedValue: string): Group => ({
  radioGroup: RadioGroup.init({ id }),
  maybeSelectedValue: Option.some(selectedValue),
})

export const init = (): Model => ({
  groups: [
    makeGroup('last-seen', 'My contacts'),
    makeGroup('font-size', 'Medium'),
    makeGroup('disabled-option', 'Ask first'),
    makeGroup('disabled-group', 'Everyone'),
    makeGroup('read-only', 'My contacts'),
    makeGroup('agent-replies', 'Ask first'),
  ],
})

// MESSAGE

export const Message = defineMessageUnion({
  GotGroupMessage: { groupId: Schema.String, message: RadioGroup.Message },
})
export type Message = typeof Message.Type

// UPDATE

const Choice = RadioGroup.create()

const findGroup = (model: Model, groupId: string): Option.Option<Group> =>
  Array.findFirst(model.groups, group => group.radioGroup.id === groupId)

const modifyGroup = (
  model: Model,
  groupId: string,
  change: (group: Group) => Group,
): Model =>
  modifyFields(model, {
    groups: Array.map(group =>
      group.radioGroup.id === groupId ? change(group) : group,
    ),
  })

const foldGroup = (groupId: string) =>
  Update.foldChild({
    update: Choice.update,
    read: (model: Model) =>
      Option.map(findGroup(model, groupId), group => group.radioGroup),
    write: (model, nextRadioGroup) =>
      modifyGroup(model, groupId, group =>
        modifyFields(group, { radioGroup: () => nextRadioGroup }),
      ),
    toParentMessage: message => Message.GotGroupMessage({ groupId, message }),
    foldOutMessage: RadioGroup.OutMessage.match<Update.Step<Model, Message>>({
      Selected:
        ({ value }) =>
        model => ({
          model: modifyGroup(model, groupId, group =>
            modifyFields(group, {
              maybeSelectedValue: () => Option.some(value),
            }),
          ),
        }),
    }),
  })

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotGroupMessage: ({ groupId, message }) =>
      foldGroup(groupId)(model, message),
  })

// VIEW

type GroupInputs = Omit<RadioGroup.ViewInputs, 'selectedValue'>

const groupView = (
  model: Model,
  groupId: string,
  inputs: GroupInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(findGroup(model, groupId), {
    onNone: () => h.empty,
    onSome: group =>
      h.submodel({
        slotId: groupId,
        model: group.radioGroup,
        view: Choice.view,
        viewInputs: { selectedValue: group.maybeSelectedValue, ...inputs },
        toParentMessage: message =>
          Message.GotGroupMessage({ groupId, message }),
      }),
  })

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  groupView(
    model,
    'last-seen',
    {
      options: LAST_SEEN_OPTIONS,
      ariaLabel: 'Who can see my last seen',
      optionToLabel: labelOf,
    },
    h,
  )

const horizontalDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  groupView(
    model,
    'font-size',
    {
      options: FONT_SIZES,
      ariaLabel: 'Chat font size',
      orientation: 'Horizontal',
      optionToLabel: labelOf,
    },
    h,
  )

const stateColumn = (
  title: string,
  group: Html,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('grid content-start gap-3')],
    [h.p([h.Class('text-xs/relaxed font-medium')], [title]), group],
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid w-full gap-6 sm:grid-cols-3')],
    [
      stateColumn(
        'One option disabled',
        groupView(
          model,
          'disabled-option',
          {
            options: REPLY_MODES,
            ariaLabel: 'Agent replies, one option disabled',
            optionToLabel: labelOf,
            isOptionDisabled: value => value === 'Send automatically',
          },
          h,
        ),
        h,
      ),
      stateColumn(
        'Disabled',
        groupView(
          model,
          'disabled-group',
          {
            options: LAST_SEEN_OPTIONS,
            ariaLabel: 'Last seen, disabled',
            optionToLabel: labelOf,
            isDisabled: true,
          },
          h,
        ),
        h,
      ),
      stateColumn(
        'Read-only',
        groupView(
          model,
          'read-only',
          {
            options: LAST_SEEN_OPTIONS,
            ariaLabel: 'Last seen, read-only',
            optionToLabel: labelOf,
            isReadOnly: true,
          },
          h,
        ),
        h,
      ),
    ],
  )

const replyOutcome = (model: Model): string =>
  pipe(
    findGroup(model, 'agent-replies'),
    Option.flatMap(group => group.maybeSelectedValue),
    Option.flatMap(value => Record.get(REPLY_MODE_OUTCOMES, value)),
    Option.getOrElse(() => 'Choose how the agent handles replies.'),
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Agent replies'] }, h),
              Card.description(
                {
                  children: ['How much freedom the agent has with your chats.'],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            children: [
              groupView(
                model,
                'agent-replies',
                {
                  options: REPLY_MODES,
                  ariaLabel: 'Agent replies',
                  optionToLabel: labelOf,
                  optionToDescription: replyModeDescription,
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'text-muted-foreground',
            children: [replyOutcome(model)],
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
    [`There is no "${demo}" demo for Radio Group.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('horizontal', () => horizontalDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
