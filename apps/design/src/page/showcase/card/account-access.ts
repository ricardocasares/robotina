import { Array, Schema, String } from 'effect'
import { FieldValidation, Submodel, type Update } from 'foldkit'
import {
  Field,
  NotValidated,
  Rule,
  isValid,
  makeRules,
  validate,
} from 'foldkit/fieldValidation'
import { type Html, type HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Alert,
  Button,
  Card,
  Icon,
  Input,
  InputGroup,
  Item,
  Separator,
} from '@robotina/ui'

// DOMAIN

const MIN_PASSPHRASE_LENGTH = 12

type SignedInDevice = Readonly<{ name: string; lastActive: string }>

const SIGNED_IN_DEVICES: ReadonlyArray<SignedInDevice> = [
  { name: 'Ricardo’s iPhone', lastActive: 'Active now' },
  { name: 'Chrome on MacBook Pro', lastActive: 'Active 2 hours ago' },
  { name: 'Firefox on Ubuntu', lastActive: 'Active 3 days ago' },
]

const Visibility = defineTaggedUnion({
  Concealed: {},
  Revealed: {},
})
type Visibility = typeof Visibility.Type

const ChangeStatus = defineTaggedUnion({
  Editing: {},
  Changed: {},
})
type ChangeStatus = typeof ChangeStatus.Type

const DevicesPanel = defineTaggedUnion({
  Hidden: {},
  Shown: {},
})
type DevicesPanel = typeof DevicesPanel.Type

const passphraseRules = makeRules({
  required: 'Enter a passphrase.',
  rules: [
    Rule.minLength(
      MIN_PASSPHRASE_LENGTH,
      `Use at least ${MIN_PASSPHRASE_LENGTH} characters.`,
    ),
    Rule.pattern(/\d/, 'Include at least one digit.'),
  ],
})

const validatePassphrase = validate(passphraseRules)

// MODEL

export const Model = Schema.Struct({
  passphrase: Field(Schema.String),
  confirmation: Schema.String,
  visibility: Visibility,
  changeStatus: ChangeStatus,
  devicesPanel: DevicesPanel,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  passphrase: NotValidated({ value: '' }),
  confirmation: '',
  visibility: Visibility.Concealed(),
  changeStatus: ChangeStatus.Editing(),
  devicesPanel: DevicesPanel.Hidden(),
})

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedPassphrase: { value: Schema.String },
  UpdatedConfirmation: { value: Schema.String },
  ClickedToggleVisibility: {},
  ClickedChangePassphrase: {},
  ClickedToggleDevices: {},
})
export type Message = typeof Message.Type

// UPDATE

const doPassphrasesMatch = (model: Model): boolean =>
  model.confirmation === model.passphrase.value

const doPassphrasesDiffer = (model: Model): boolean =>
  !String.isEmpty(model.confirmation) && !doPassphrasesMatch(model)

const canChangePassphrase = (model: Model): boolean =>
  isValid(passphraseRules)(model.passphrase) && doPassphrasesMatch(model)

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedPassphrase: ({ value }) => ({
      model: modifyFields(model, {
        passphrase: () => validatePassphrase(value),
        changeStatus: () => ChangeStatus.Editing(),
      }),
    }),

    UpdatedConfirmation: ({ value }) => ({
      model: modifyFields(model, {
        confirmation: () => value,
        changeStatus: () => ChangeStatus.Editing(),
      }),
    }),

    ClickedToggleVisibility: () => ({
      model: modifyFields(model, {
        visibility: visibility =>
          Visibility.match(visibility, {
            Concealed: () => Visibility.Revealed(),
            Revealed: () => Visibility.Concealed(),
          }),
      }),
    }),

    ClickedChangePassphrase: () => {
      if (!canChangePassphrase(model)) {
        return { model }
      }

      return {
        model: modifyFields(model, {
          passphrase: () => NotValidated({ value: '' }),
          confirmation: () => '',
          visibility: () => Visibility.Concealed(),
          changeStatus: () => ChangeStatus.Changed(),
        }),
      }
    },

    ClickedToggleDevices: () => ({
      model: modifyFields(model, {
        devicesPanel: devicesPanel =>
          DevicesPanel.match(devicesPanel, {
            Hidden: () => DevicesPanel.Shown(),
            Shown: () => DevicesPanel.Hidden(),
          }),
      }),
    }),
  })

// VIEW

const errorSlot = (field: Field<string>) =>
  FieldValidation.match(field, {
    onNotValidated: () => ({}),
    onValidating: () => ({}),
    onValid: () => ({}),
    onInvalid: ({ errors }) => ({ error: [Array.headNonEmpty(errors)] }),
  })

const inputType = (visibility: Visibility): string =>
  Visibility.match(visibility, {
    Concealed: () => 'password',
    Revealed: () => 'text',
  })

const revealButton = (visibility: Visibility, h: HtmlBuilder<Message>): Html =>
  InputGroup.button(
    {
      size: 'icon-xs',
      onClick: Message.ClickedToggleVisibility(),
      attributes: [
        h.AriaLabel(
          Visibility.match(visibility, {
            Concealed: () => 'Show passphrase',
            Revealed: () => 'Hide passphrase',
          }),
        ),
      ],
      children: [
        Visibility.match(visibility, {
          Concealed: () => Icon.eye(''),
          Revealed: () => Icon.eyeOff(''),
        }),
      ],
    },
    h,
  )

const mismatchAlert = (model: Model, h: HtmlBuilder<Message>): Html =>
  doPassphrasesDiffer(model)
    ? Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The passphrases differ'],
          description: ['Type the same passphrase in both fields.'],
        },
        h,
      )
    : h.empty

const changedAlert = (
  changeStatus: ChangeStatus,
  h: HtmlBuilder<Message>,
): Html =>
  ChangeStatus.match(changeStatus, {
    Editing: () => h.empty,
    Changed: () =>
      Alert.view(
        {
          role: 'status',
          icon: Icon.circleCheck(''),
          title: ['Passphrase changed'],
          description: ['Your other devices will ask for the new one.'],
        },
        h,
      ),
  })

const deviceItem = (device: SignedInDevice, h: HtmlBuilder<Message>): Html =>
  Item.view(
    {
      key: device.name,
      variant: 'outline',
      size: 'xs',
      isListItem: true,
      children: [
        Item.content(
          {
            children: [
              Item.title({ children: [device.name] }, h),
              Item.description({ children: [device.lastActive] }, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const devicesList = (
  devicesPanel: DevicesPanel,
  h: HtmlBuilder<Message>,
): Html =>
  DevicesPanel.match(devicesPanel, {
    Hidden: () => h.empty,
    Shown: () =>
      Item.group(
        {
          className: 'gap-2',
          children: Array.map(SIGNED_IN_DEVICES, device =>
            deviceItem(device, h),
          ),
        },
        h,
      ),
  })

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      className: 'w-full',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Account access'] }, h),
              Card.description(
                {
                  children: [
                    'Change the passphrase that unlocks your chat export.',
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
              InputGroup.view(
                {
                  id: 'account-access-passphrase',
                  type: inputType(model.visibility),
                  value: model.passphrase.value,
                  onInput: value => Message.UpdatedPassphrase({ value }),
                  label: ['New passphrase'],
                  description: [
                    `At least ${MIN_PASSPHRASE_LENGTH} characters, with one digit.`,
                  ],
                  inlineEnd: [revealButton(model.visibility, h)],
                  ...errorSlot(model.passphrase),
                },
                h,
              ),
              Input.view(
                {
                  id: 'account-access-confirmation',
                  type: inputType(model.visibility),
                  value: model.confirmation,
                  onInput: value => Message.UpdatedConfirmation({ value }),
                  label: ['Confirm passphrase'],
                  isInvalid: doPassphrasesDiffer(model),
                },
                h,
              ),
              mismatchAlert(model, h),
              changedAlert(model.changeStatus, h),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'flex-col items-stretch gap-3',
            children: [
              Button.view(
                {
                  className: 'self-start',
                  onClick: Message.ClickedChangePassphrase(),
                  isDisabled: !canChangePassphrase(model),
                  children: ['Change passphrase'],
                },
                h,
              ),
              Separator.view({}, h),
              h.div(
                [h.Class('flex items-center justify-between gap-2')],
                [
                  h.p(
                    [h.Class('text-xs/relaxed text-muted-foreground')],
                    [`Signed in devices: ${SIGNED_IN_DEVICES.length}`],
                  ),
                  Button.view(
                    {
                      variant: 'link',
                      size: 'sm',
                      onClick: Message.ClickedToggleDevices(),
                      children: [
                        DevicesPanel.match(model.devicesPanel, {
                          Hidden: () => 'Review devices',
                          Shown: () => 'Hide devices',
                        }),
                      ],
                    },
                    h,
                  ),
                ],
              ),
              devicesList(model.devicesPanel, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  ),
)
