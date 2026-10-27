import { Array, Match, Option, Schema, pipe } from 'effect'
import { FieldValidation, Submodel, type Update } from 'foldkit'
import { Field, makeRules, validate } from 'foldkit/fieldValidation'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Card, Select } from '@whatsabi/ui'

// DOMAIN

type Choice = Readonly<{ value: string; label: string }>

type ModelChoice = Choice & Readonly<{ size: string }>

const MODEL_CHOICES: ReadonlyArray<ModelChoice> = [
  { value: 'qwen3-0.6b', label: 'Qwen3 0.6B', size: '380 MB' },
  { value: 'gemma-3-1b', label: 'Gemma 3 1B', size: '760 MB' },
  { value: 'smollm3-3b', label: 'SmolLM3 3B', size: '1.9 GB' },
]

const LANGUAGE_CHOICES: ReadonlyArray<Choice> = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'pt', label: 'Português' },
]

const REPLY_DELAY_CHOICES: ReadonlyArray<Choice> = [
  { value: 'instant', label: 'Instantly' },
  { value: '30s', label: 'After 30 seconds' },
  { value: '2m', label: 'After 2 minutes' },
]

const labelOf = (choices: ReadonlyArray<Choice>, value: string): string =>
  pipe(
    choices,
    Array.findFirst(choice => choice.value === value),
    Option.match({
      onNone: () => 'no choice yet',
      onSome: choice => choice.label,
    }),
  )

// MODEL

export const Model = Schema.Struct({
  modelName: Schema.String,
  language: Schema.String,
  replyDelay: Schema.String,
  requiredModel: Field(Schema.String),
  agentModel: Schema.String,
  agentLanguage: Schema.String,
})
export type Model = typeof Model.Type

const requiredModelRules = makeRules({ required: 'Pick a model to continue.' })

const validateRequiredModel = validate(requiredModelRules)

export const init = (): Model => ({
  modelName: 'qwen3-0.6b',
  language: 'en',
  replyDelay: 'instant',
  requiredModel: validateRequiredModel(''),
  agentModel: 'gemma-3-1b',
  agentLanguage: 'pt',
})

// MESSAGE

export const Message = defineMessageUnion({
  SelectedModel: { value: Schema.String },
  SelectedLanguage: { value: Schema.String },
  SelectedReplyDelay: { value: Schema.String },
  SelectedRequiredModel: { value: Schema.String },
  SelectedAgentModel: { value: Schema.String },
  SelectedAgentLanguage: { value: Schema.String },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    SelectedModel: ({ value }) => ({
      model: modifyFields(model, { modelName: () => value }),
    }),

    SelectedLanguage: ({ value }) => ({
      model: modifyFields(model, { language: () => value }),
    }),

    SelectedReplyDelay: ({ value }) => ({
      model: modifyFields(model, { replyDelay: () => value }),
    }),

    SelectedRequiredModel: ({ value }) => ({
      model: modifyFields(model, {
        requiredModel: () => validateRequiredModel(value),
      }),
    }),

    SelectedAgentModel: ({ value }) => ({
      model: modifyFields(model, { agentModel: () => value }),
    }),

    SelectedAgentLanguage: ({ value }) => ({
      model: modifyFields(model, { agentLanguage: () => value }),
    }),
  })

// VIEW

const DEMO_CLASS_NAME = 'flex w-full max-w-sm flex-col gap-4'

const errorSlot = (field: Field<string>) =>
  FieldValidation.match(field, {
    onNotValidated: () => ({}),
    onValidating: () => ({}),
    onValid: () => ({}),
    onInvalid: ({ errors }) => ({ error: [Array.headNonEmpty(errors)] }),
  })

const choiceOptions = (
  choices: ReadonlyArray<Choice>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Array.map(choices, ({ value, label }) =>
    Select.option({ value, children: [label] }, h),
  )

const placeholderOption = (label: string, h: HtmlBuilder<Message>): Html =>
  Select.option({ value: '', isDisabled: true, children: [label] }, h)

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Select.view(
        {
          id: 'select-basic-model',
          value: model.modelName,
          onChange: value => Message.SelectedModel({ value }),
          label: ['Model'],
          description: ['Runs in your browser. Nothing leaves this device.'],
          children: choiceOptions(MODEL_CHOICES, h),
        },
        h,
      ),
    ],
  )

const sizesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Select.view(
        {
          id: 'select-sizes-language',
          value: model.language,
          onChange: value => Message.SelectedLanguage({ value }),
          label: ['Reply language'],
          children: choiceOptions(LANGUAGE_CHOICES, h),
        },
        h,
      ),
      Select.view(
        {
          id: 'select-sizes-reply-delay',
          size: 'sm',
          value: model.replyDelay,
          onChange: value => Message.SelectedReplyDelay({ value }),
          label: ['Reply delay'],
          children: choiceOptions(REPLY_DELAY_CHOICES, h),
        },
        h,
      ),
    ],
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Select.view(
        {
          id: 'select-states-disabled',
          value: 'gemma-3-1b',
          isDisabled: true,
          label: ['Model'],
          description: ['Locked while the download is running.'],
          children: choiceOptions(MODEL_CHOICES, h),
        },
        h,
      ),
      Select.view(
        {
          id: 'select-states-invalid',
          value: model.requiredModel.value,
          onChange: value => Message.SelectedRequiredModel({ value }),
          label: ['Model'],
          children: [
            placeholderOption('Choose a model', h),
            ...choiceOptions(MODEL_CHOICES, h),
          ],
          ...errorSlot(model.requiredModel),
        },
        h,
      ),
    ],
  )

const modelDetail = (value: string): string =>
  pipe(
    MODEL_CHOICES,
    Array.findFirst(choice => choice.value === value),
    Option.match({
      onNone: () => 'Choose a model to download.',
      onSome: choice => `${choice.size} download. Runs offline.`,
    }),
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Agent'] }, h),
              Card.description(
                {
                  children: [
                    `Replies in ${labelOf(LANGUAGE_CHOICES, model.agentLanguage)} with ${labelOf(MODEL_CHOICES, model.agentModel)}.`,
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
              Select.view(
                {
                  id: 'select-composed-model',
                  value: model.agentModel,
                  onChange: value => Message.SelectedAgentModel({ value }),
                  label: ['Model'],
                  description: [modelDetail(model.agentModel)],
                  children: choiceOptions(MODEL_CHOICES, h),
                },
                h,
              ),
              Select.view(
                {
                  id: 'select-composed-language',
                  value: model.agentLanguage,
                  onChange: value => Message.SelectedAgentLanguage({ value }),
                  label: ['Reply language'],
                  children: choiceOptions(LANGUAGE_CHOICES, h),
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
    [`There is no "${demo}" demo for Select.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('sizes', () => sizesDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
