import { Array, Effect, Match, Schema, String, pipe } from 'effect'
import { Command, FieldValidation, Submodel, type Update } from 'foldkit'
import { Field, Rule, makeRules, validate } from 'foldkit/fieldValidation'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Card, Icon, InputGroup, Kbd } from '@whatsabi/ui'

// MODEL

const PAIRING_CODE = 'K7Q2-M9XD'

const CopyStatus = defineTaggedUnion({
  Idle: {},
  Copied: {},
  Failed: {},
})
type CopyStatus = typeof CopyStatus.Type

export const Model = Schema.Struct({
  number: Schema.String,
  query: Schema.String,
  copyStatus: CopyStatus,
  invalidNumber: Field(Schema.String),
  subdomain: Schema.String,
  timeoutSeconds: Schema.String,
})
export type Model = typeof Model.Type

const brazilianNumberRules = makeRules({
  required: 'Enter the number without the country code.',
  rules: [Rule.pattern(/^\d{10,11}$/, 'Use 10 or 11 digits, with no spaces.')],
  isEmpty: value => pipe(value, String.trim, String.isEmpty),
})

const validateBrazilianNumber = validate(brazilianNumberRules)

export const init = (): Model => ({
  number: '',
  query: '',
  copyStatus: CopyStatus.Idle(),
  invalidNumber: validateBrazilianNumber('1191234'),
  subdomain: 'ricardo',
  timeoutSeconds: '30',
})

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedNumber: { value: Schema.String },
  UpdatedQuery: { value: Schema.String },
  ClickedClearQuery: {},
  ClickedCopyPairingCode: {},
  SucceededCopyPairingCode: {},
  FailedCopyPairingCode: {},
  UpdatedInvalidNumber: { value: Schema.String },
  UpdatedSubdomain: { value: Schema.String },
  UpdatedTimeoutSeconds: { value: Schema.String },
})
export type Message = typeof Message.Type

// UPDATE

const CopyPairingCode = Command.define('CopyPairingCode', {
  args: { code: Schema.String },
  messages: [Message.SucceededCopyPairingCode, Message.FailedCopyPairingCode],
  execute: ({ code }) =>
    Effect.tryPromise({
      try: () => navigator.clipboard.writeText(code),
      catch: () => new Error('Failed to copy the pairing code'),
    }).pipe(
      Effect.as(Message.SucceededCopyPairingCode()),
      Effect.catch(() => Effect.succeed(Message.FailedCopyPairingCode())),
    ),
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedNumber: ({ value }) => ({
      model: modifyFields(model, { number: () => value }),
    }),

    UpdatedQuery: ({ value }) => ({
      model: modifyFields(model, { query: () => value }),
    }),

    ClickedClearQuery: () => ({
      model: modifyFields(model, { query: () => '' }),
    }),

    ClickedCopyPairingCode: () => ({
      model,
      commands: [CopyPairingCode({ code: PAIRING_CODE })],
    }),

    SucceededCopyPairingCode: () => ({
      model: modifyFields(model, { copyStatus: () => CopyStatus.Copied() }),
    }),

    FailedCopyPairingCode: () => ({
      model: modifyFields(model, { copyStatus: () => CopyStatus.Failed() }),
    }),

    UpdatedInvalidNumber: ({ value }) => ({
      model: modifyFields(model, {
        invalidNumber: () => validateBrazilianNumber(value),
      }),
    }),

    UpdatedSubdomain: ({ value }) => ({
      model: modifyFields(model, { subdomain: () => value }),
    }),

    UpdatedTimeoutSeconds: ({ value }) => ({
      model: modifyFields(model, { timeoutSeconds: () => value }),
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

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      InputGroup.view(
        {
          id: 'input-group-basic-number',
          type: 'tel',
          value: model.number,
          onInput: value => Message.UpdatedNumber({ value }),
          placeholder: '11 91234 5678',
          label: ['WhatsApp number'],
          description: ['The country code is added for you.'],
          inlineStart: [InputGroup.text({ children: ['+55'] }, h)],
        },
        h,
      ),
    ],
  )

const searchEnd = (
  model: Model,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  String.isEmpty(model.query)
    ? [Kbd.view({ children: ['/'] }, h)]
    : [
        InputGroup.button(
          {
            size: 'icon-xs',
            onClick: Message.ClickedClearQuery(),
            attributes: [h.AriaLabel('Clear the search')],
            children: [Icon.x('')],
          },
          h,
        ),
      ]

const copyLabel = (status: CopyStatus): string =>
  CopyStatus.match(status, {
    Idle: () => 'Copy',
    Copied: () => 'Copied',
    Failed: () => 'Copy failed',
  })

const addonsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      InputGroup.view(
        {
          id: 'input-group-addons-search',
          value: model.query,
          onInput: value => Message.UpdatedQuery({ value }),
          placeholder: 'Search chats',
          label: ['Search'],
          inlineStart: [Icon.search('')],
          inlineEnd: searchEnd(model, h),
        },
        h,
      ),
      InputGroup.view(
        {
          id: 'input-group-addons-pairing-code',
          value: PAIRING_CODE,
          isReadOnly: true,
          label: ['Pairing code'],
          description: ['Enter it in WhatsApp under Linked devices.'],
          inlineEnd: [
            InputGroup.button(
              {
                variant: 'secondary',
                onClick: Message.ClickedCopyPairingCode(),
                children: [copyLabel(model.copyStatus)],
              },
              h,
            ),
          ],
        },
        h,
      ),
    ],
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      InputGroup.view(
        {
          id: 'input-group-states-disabled',
          type: 'tel',
          value: '11 91234 5678',
          isDisabled: true,
          label: ['WhatsApp number'],
          inlineStart: [InputGroup.text({ children: ['+55'] }, h)],
        },
        h,
      ),
      InputGroup.view(
        {
          id: 'input-group-states-read-only',
          value: 'wsb-4f2c91d7',
          isReadOnly: true,
          label: ['Session ID'],
          inlineStart: [Icon.info('')],
        },
        h,
      ),
      InputGroup.view(
        {
          id: 'input-group-states-invalid',
          type: 'tel',
          value: model.invalidNumber.value,
          onInput: value => Message.UpdatedInvalidNumber({ value }),
          label: ['WhatsApp number'],
          inlineStart: [InputGroup.text({ children: ['+55'] }, h)],
          ...errorSlot(model.invalidNumber),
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
              Card.title({ children: ['Agent webhook'] }, h),
              Card.description(
                { children: ['Where the agent posts each reply.'] },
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
              InputGroup.view(
                {
                  id: 'input-group-composed-subdomain',
                  value: model.subdomain,
                  onInput: value => Message.UpdatedSubdomain({ value }),
                  label: ['Address'],
                  inlineStart: [InputGroup.text({ children: ['https://'] }, h)],
                  inlineEnd: [
                    InputGroup.text({ children: ['.whatsabi.app'] }, h),
                  ],
                },
                h,
              ),
              InputGroup.view(
                {
                  id: 'input-group-composed-timeout',
                  type: 'number',
                  value: model.timeoutSeconds,
                  onInput: value => Message.UpdatedTimeoutSeconds({ value }),
                  label: ['Timeout'],
                  description: ['The agent gives up after this long.'],
                  inlineEnd: [InputGroup.text({ children: ['seconds'] }, h)],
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
    [`There is no "${demo}" demo for Input Group.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('addons', () => addonsDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
