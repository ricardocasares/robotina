import { Array, Match, Schema, String, pipe } from 'effect'
import { FieldValidation, Submodel, type Update } from 'foldkit'
import {
  Field,
  NotValidated,
  Rule,
  isValid,
  makeRules,
  validate,
} from 'foldkit/fieldValidation'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Button, Card, Input } from '@robotina/ui'

// MODEL

const Pairing = defineTaggedUnion({
  Idle: {},
  CodeRequested: { number: Schema.String },
})
type Pairing = typeof Pairing.Type

export const Model = Schema.Struct({
  contactName: Schema.String,
  phoneNumber: Schema.String,
  backupEmail: Schema.String,
  passphrase: Schema.String,
  displayName: Field(Schema.String),
  whatsappNumber: Field(Schema.String),
  pairing: Pairing,
})
export type Model = typeof Model.Type

const displayNameRules = makeRules({
  required: 'Enter a display name.',
  isEmpty: value => pipe(value, String.trim, String.isEmpty),
})

const whatsappNumberRules = makeRules({
  required: 'Enter the number the phone is registered to.',
  rules: [
    Rule.pattern(
      /^\+[1-9]\d{7,14}$/,
      'Use the international format, like +5511912345678.',
    ),
  ],
  isEmpty: value => pipe(value, String.trim, String.isEmpty),
})

const validateDisplayName = validate(displayNameRules)
const validateWhatsappNumber = validate(whatsappNumberRules)

export const init = (): Model => ({
  contactName: '',
  phoneNumber: '',
  backupEmail: '',
  passphrase: '',
  displayName: validateDisplayName(''),
  whatsappNumber: NotValidated({ value: '' }),
  pairing: Pairing.Idle(),
})

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedContactName: { value: Schema.String },
  UpdatedPhoneNumber: { value: Schema.String },
  UpdatedBackupEmail: { value: Schema.String },
  UpdatedPassphrase: { value: Schema.String },
  UpdatedDisplayName: { value: Schema.String },
  UpdatedWhatsappNumber: { value: Schema.String },
  ClickedRequestPairingCode: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedContactName: ({ value }) => ({
      model: modifyFields(model, { contactName: () => value }),
    }),

    UpdatedPhoneNumber: ({ value }) => ({
      model: modifyFields(model, { phoneNumber: () => value }),
    }),

    UpdatedBackupEmail: ({ value }) => ({
      model: modifyFields(model, { backupEmail: () => value }),
    }),

    UpdatedPassphrase: ({ value }) => ({
      model: modifyFields(model, { passphrase: () => value }),
    }),

    UpdatedDisplayName: ({ value }) => ({
      model: modifyFields(model, {
        displayName: () => validateDisplayName(value),
      }),
    }),

    UpdatedWhatsappNumber: ({ value }) => ({
      model: modifyFields(model, {
        whatsappNumber: () => validateWhatsappNumber(value),
        pairing: () => Pairing.Idle(),
      }),
    }),

    ClickedRequestPairingCode: () => {
      if (!isValid(whatsappNumberRules)(model.whatsappNumber)) {
        return { model }
      }

      return {
        model: modifyFields(model, {
          pairing: () =>
            Pairing.CodeRequested({ number: model.whatsappNumber.value }),
        }),
      }
    },
  })

// VIEW

const DEMO_CLASS_NAME = 'flex w-full max-w-sm flex-col gap-4'

const DEMO_PAIRING_CODE = 'K7Q2-M9XD'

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
      Input.view(
        {
          id: 'input-basic-contact-name',
          value: model.contactName,
          onInput: value => Message.UpdatedContactName({ value }),
          placeholder: 'Ada Lovelace',
          label: ['Contact name'],
          description: ['How they appear in your chat list.'],
        },
        h,
      ),
    ],
  )

const typesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Input.view(
        {
          id: 'input-types-phone-number',
          type: 'tel',
          value: model.phoneNumber,
          onInput: value => Message.UpdatedPhoneNumber({ value }),
          placeholder: '+55 11 91234 5678',
          label: ['WhatsApp number'],
        },
        h,
      ),
      Input.view(
        {
          id: 'input-types-backup-email',
          type: 'email',
          value: model.backupEmail,
          onInput: value => Message.UpdatedBackupEmail({ value }),
          placeholder: 'ada@example.com',
          label: ['Backup email'],
        },
        h,
      ),
      Input.view(
        {
          id: 'input-types-passphrase',
          type: 'password',
          value: model.passphrase,
          onInput: value => Message.UpdatedPassphrase({ value }),
          label: ['Backup passphrase'],
          description: ['Encrypts the chat export. We cannot recover it.'],
        },
        h,
      ),
    ],
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Input.view(
        {
          id: 'input-states-disabled',
          value: 'Ricardo’s iPhone',
          isDisabled: true,
          label: ['Device name'],
          description: ['Linked devices cannot be renamed.'],
        },
        h,
      ),
      Input.view(
        {
          id: 'input-states-read-only',
          value: 'wsb-4f2c91d7',
          isReadOnly: true,
          label: ['Session ID'],
          description: ['Select it to copy. It cannot be edited.'],
        },
        h,
      ),
      Input.view(
        {
          id: 'input-states-invalid',
          value: model.displayName.value,
          onInput: value => Message.UpdatedDisplayName({ value }),
          label: ['Display name'],
          ...errorSlot(model.displayName),
        },
        h,
      ),
    ],
  )

const pairingCodeField = (pairing: Pairing, h: HtmlBuilder<Message>): Html =>
  Pairing.match(pairing, {
    Idle: () => h.empty,
    CodeRequested: ({ number }) =>
      Input.view(
        {
          id: 'input-composed-pairing-code',
          value: DEMO_PAIRING_CODE,
          isReadOnly: true,
          label: ['Pairing code'],
          description: [`Enter it in WhatsApp on ${number}.`],
        },
        h,
      ),
  })

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Link a device'] }, h),
              Card.description(
                { children: ['Pair Robotina with your WhatsApp account.'] },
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
              Input.view(
                {
                  id: 'input-composed-whatsapp-number',
                  type: 'tel',
                  value: model.whatsappNumber.value,
                  onInput: value => Message.UpdatedWhatsappNumber({ value }),
                  placeholder: '+5511912345678',
                  label: ['WhatsApp number'],
                  description: ['The number the phone is registered to.'],
                  ...errorSlot(model.whatsappNumber),
                },
                h,
              ),
              pairingCodeField(model.pairing, h),
            ],
          },
          h,
        ),
        Card.footer(
          {
            children: [
              Button.view(
                {
                  onClick: Message.ClickedRequestPairingCode(),
                  isDisabled: !isValid(whatsappNumberRules)(
                    model.whatsappNumber,
                  ),
                  children: ['Request pairing code'],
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
    [`There is no "${demo}" demo for Input.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('types', () => typesDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
