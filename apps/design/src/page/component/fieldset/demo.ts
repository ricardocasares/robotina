import { Array, Match, Option, Schema, String } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Button, Card, Fieldset, Input, Select, Textarea } from '@robotina/ui'

// MODEL

const DeviceAccess = defineTaggedUnion({
  Editable: {},
  Locked: {},
})
type DeviceAccess = typeof DeviceAccess.Type

const AGENT_MODELS: ReadonlyArray<Readonly<{ value: string; label: string }>> =
  [
    { value: 'qwen3-0.6b', label: 'Qwen3 0.6B' },
    { value: 'gemma-3-1b', label: 'Gemma 3 1B' },
  ]

const REPLY_LANGUAGES: ReadonlyArray<
  Readonly<{ value: string; label: string }>
> = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'pt', label: 'Português' },
]

const REPLY_DELAYS: ReadonlyArray<Readonly<{ value: string; label: string }>> =
  [
    { value: 'instant', label: 'Instantly' },
    { value: '30s', label: 'After 30 seconds' },
    { value: '2m', label: 'After 2 minutes' },
  ]

export const Model = Schema.Struct({
  displayName: Schema.String,
  about: Schema.String,
  opens: Schema.String,
  closes: Schema.String,
  language: Schema.String,
  replyDelay: Schema.String,
  deviceName: Schema.String,
  deviceAccess: DeviceAccess,
  agentName: Schema.String,
  agentModel: Schema.String,
  maybeCreatedAgent: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  displayName: 'Ricardo',
  about: 'Hey there! I am using Robotina.',
  opens: '09:00',
  closes: '18:00',
  language: 'en',
  replyDelay: 'instant',
  deviceName: 'Ricardo’s iPhone',
  deviceAccess: DeviceAccess.Editable(),
  agentName: '',
  agentModel: 'qwen3-0.6b',
  maybeCreatedAgent: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedDisplayName: { value: Schema.String },
  UpdatedAbout: { value: Schema.String },
  UpdatedOpens: { value: Schema.String },
  UpdatedCloses: { value: Schema.String },
  SelectedLanguage: { value: Schema.String },
  SelectedReplyDelay: { value: Schema.String },
  UpdatedDeviceName: { value: Schema.String },
  ClickedToggleDeviceAccess: {},
  UpdatedAgentName: { value: Schema.String },
  SelectedAgentModel: { value: Schema.String },
  ClickedCreateAgent: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedDisplayName: ({ value }) => ({
      model: modifyFields(model, { displayName: () => value }),
    }),

    UpdatedAbout: ({ value }) => ({
      model: modifyFields(model, { about: () => value }),
    }),

    UpdatedOpens: ({ value }) => ({
      model: modifyFields(model, { opens: () => value }),
    }),

    UpdatedCloses: ({ value }) => ({
      model: modifyFields(model, { closes: () => value }),
    }),

    SelectedLanguage: ({ value }) => ({
      model: modifyFields(model, { language: () => value }),
    }),

    SelectedReplyDelay: ({ value }) => ({
      model: modifyFields(model, { replyDelay: () => value }),
    }),

    UpdatedDeviceName: ({ value }) => ({
      model: modifyFields(model, { deviceName: () => value }),
    }),

    ClickedToggleDeviceAccess: () => ({
      model: modifyFields(model, {
        deviceAccess: access =>
          DeviceAccess.match(access, {
            Editable: () => DeviceAccess.Locked(),
            Locked: () => DeviceAccess.Editable(),
          }),
      }),
    }),

    UpdatedAgentName: ({ value }) => ({
      model: modifyFields(model, {
        agentName: () => value,
        maybeCreatedAgent: () => Option.none(),
      }),
    }),

    SelectedAgentModel: ({ value }) => ({
      model: modifyFields(model, {
        agentModel: () => value,
        maybeCreatedAgent: () => Option.none(),
      }),
    }),

    ClickedCreateAgent: () => ({
      model: modifyFields(model, {
        maybeCreatedAgent: () => Option.some(model.agentName),
      }),
    }),
  })

// VIEW

const DEMO_CLASS_NAME = 'flex w-full max-w-sm flex-col gap-6'

const options = (
  choices: ReadonlyArray<Readonly<{ value: string; label: string }>>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Array.map(choices, ({ value, label }) =>
    Select.option({ value, children: [label] }, h),
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Fieldset.view(
        {
          id: 'fieldset-basic-profile',
          legend: ['Profile'],
          description: ['Shown to people you message.'],
          children: [
            Fieldset.group(
              {
                children: [
                  Input.view(
                    {
                      id: 'fieldset-basic-display-name',
                      value: model.displayName,
                      onInput: value => Message.UpdatedDisplayName({ value }),
                      label: ['Display name'],
                    },
                    h,
                  ),
                  Textarea.view(
                    {
                      id: 'fieldset-basic-about',
                      value: model.about,
                      onInput: value => Message.UpdatedAbout({ value }),
                      label: ['About'],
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
    ],
  )

const variantsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Fieldset.view(
        {
          id: 'fieldset-variants-hours',
          legend: ['Business hours'],
          description: ['Messages outside these hours get your away message.'],
          children: [
            Fieldset.group(
              {
                className: 'grid grid-cols-2',
                children: [
                  Input.view(
                    {
                      id: 'fieldset-variants-opens',
                      type: 'time',
                      value: model.opens,
                      onInput: value => Message.UpdatedOpens({ value }),
                      label: ['Opens'],
                    },
                    h,
                  ),
                  Input.view(
                    {
                      id: 'fieldset-variants-closes',
                      type: 'time',
                      value: model.closes,
                      onInput: value => Message.UpdatedCloses({ value }),
                      label: ['Closes'],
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
      Fieldset.view(
        {
          id: 'fieldset-variants-replies',
          variant: 'label',
          legend: ['Replies'],
          children: [
            Fieldset.group(
              {
                children: [
                  Select.view(
                    {
                      id: 'fieldset-variants-language',
                      value: model.language,
                      onChange: value => Message.SelectedLanguage({ value }),
                      label: ['Language'],
                      children: options(REPLY_LANGUAGES, h),
                    },
                    h,
                  ),
                  Select.view(
                    {
                      id: 'fieldset-variants-reply-delay',
                      value: model.replyDelay,
                      onChange: value => Message.SelectedReplyDelay({ value }),
                      label: ['Delay'],
                      children: options(REPLY_DELAYS, h),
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
    ],
  )

const isDeviceLocked = (access: DeviceAccess): boolean =>
  DeviceAccess.match(access, {
    Editable: () => false,
    Locked: () => true,
  })

const disabledDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Fieldset.view(
        {
          id: 'fieldset-disabled-device',
          legend: ['Linked phone'],
          description: ['Locking the group disables every control inside it.'],
          isDisabled: isDeviceLocked(model.deviceAccess),
          children: [
            Input.view(
              {
                id: 'fieldset-disabled-device-name',
                value: model.deviceName,
                onInput: value => Message.UpdatedDeviceName({ value }),
                label: ['Device name'],
              },
              h,
            ),
          ],
        },
        h,
      ),
      Button.view(
        {
          variant: 'outline',
          className: 'self-start',
          onClick: Message.ClickedToggleDeviceAccess(),
          children: [
            DeviceAccess.match(model.deviceAccess, {
              Editable: () => 'Lock the phone',
              Locked: () => 'Unlock the phone',
            }),
          ],
        },
        h,
      ),
    ],
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['New agent'] }, h),
              Card.description(
                {
                  children: [
                    Option.match(model.maybeCreatedAgent, {
                      onNone: () => 'Give it a name and a model.',
                      onSome: name => `${name} is ready to reply.`,
                    }),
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
            children: [
              Fieldset.view(
                {
                  id: 'fieldset-composed-agent',
                  legend: ['Agent'],
                  children: [
                    Fieldset.group(
                      {
                        children: [
                          Input.view(
                            {
                              id: 'fieldset-composed-agent-name',
                              value: model.agentName,
                              onInput: value =>
                                Message.UpdatedAgentName({ value }),
                              placeholder: 'Aria',
                              label: ['Name'],
                            },
                            h,
                          ),
                          Select.view(
                            {
                              id: 'fieldset-composed-agent-model',
                              value: model.agentModel,
                              onChange: value =>
                                Message.SelectedAgentModel({ value }),
                              label: ['Model'],
                              children: options(AGENT_MODELS, h),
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
            ],
          },
          h,
        ),
        Card.footer(
          {
            children: [
              Button.view(
                {
                  onClick: Message.ClickedCreateAgent(),
                  isDisabled: String.isEmpty(model.agentName),
                  children: ['Create agent'],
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

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Fieldset.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('variants', () => variantsDemo(model, h)),
      Match.when('disabled', () => disabledDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
