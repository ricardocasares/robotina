import {
  Array,
  Duration,
  Effect,
  Match,
  Option,
  Predicate,
  Result,
  Schema,
  Stream,
  String,
  pipe,
} from 'effect'
import {
  Command,
  FieldValidation,
  ManagedResource,
  Submodel,
  Subscription,
  Update,
} from 'foldkit'
import {
  Field,
  NotValidated,
  isValid,
  makeRules,
  validate,
} from 'foldkit/fieldValidation'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'
import { encode } from 'uqr'

import { Clipboard } from '@effect/platform-browser'
import {
  Button,
  Disclosure,
  Empty,
  Icon,
  InputGroup,
  Kbd,
  Progress,
  Spinner,
} from '@robotina/ui'
import type { SendError } from '@robotina/whatsapp'

import * as PhoneNumber from '../../../domain/phoneNumber'
import { SessionState, describe } from '../../../domain/session'
import { Session, type SessionService } from '../../../whatsapp/session'

/**
 * The link page: what the chat area shows while the browser is not linked
 * to an account. One `Empty` centred in the pane holds the QR code the
 * phone scans, a countdown to the next code, a refresh button, and a
 * pairing code for people who would rather type eight characters into
 * WhatsApp than scan.
 *
 * The connection is the root's. The page shows what `ViewInputs.session`
 * says (a QR code while the connection is pairing, an explanation and the
 * one button that applies otherwise) and learns the facts the root knows
 * through `receiveQrCode`, `informConnecting` and `informPairing`. A new
 * code is a new connection, so the page never refreshes anything itself:
 * it asks the parent with `RequestedRefresh`.
 */

// DOMAIN

export const QrDisplay = defineTaggedUnion({
  Waiting: {},
  Showing: {
    data: Schema.String,
    index: Schema.Int,
    secondsRemaining: Schema.Int,
    lifetimeSeconds: Schema.Int,
  },
})
export type QrDisplay = typeof QrDisplay.Type

export const PairingCode = defineTaggedUnion({
  Idle: {},
  Requesting: { phoneNumber: Schema.String },
  Issued: { phoneNumber: Schema.String, code: Schema.String },
  Renewing: { phoneNumber: Schema.String },
  Failed: { phoneNumber: Schema.String, reason: Schema.String },
})
export type PairingCode = typeof PairingCode.Type

export const CopyStatus = defineTaggedUnion({
  Idle: {},
  Copied: {},
  Failed: {},
})
export type CopyStatus = typeof CopyStatus.Type

/** How long the first code of a connection lives: the package's `qrTimeout`. */
export const QR_LIFETIME_FIRST_SECONDS = 60

/** How long every later code of the same connection lives. */
export const QR_LIFETIME_NEXT_SECONDS = 20

const FIRST_QR_INDEX = 0

const NO_QR_INDEX = -1

const PHONE_NUMBER_MIN_DIGITS = 7

const NOT_READY_TO_PAIR = 'Not ready to pair yet. Refresh and try again.'

/** The digits of what a person typed (`+54 9 11 1234-5678`), when there are 7 to 15 of them. */
const digitsOf = (raw: string): Option.Option<string> =>
  pipe(
    PhoneNumber.fromInput(raw),
    Option.filter(digits => String.length(digits) >= PHONE_NUMBER_MIN_DIGITS),
  )

const phoneNumberRules = makeRules({
  required: 'Enter the number your WhatsApp account uses.',
  rules: [
    [
      value => Option.isSome(digitsOf(value)),
      'Use 7 to 15 digits, with the country code.',
    ],
  ],
  isEmpty: value => pipe(value, String.trim, String.isEmpty),
})

const validatePhoneNumber = validate(phoneNumberRules)

const lifetimeOf = (index: number): number =>
  index === FIRST_QR_INDEX
    ? QR_LIFETIME_FIRST_SECONDS
    : QR_LIFETIME_NEXT_SECONDS

const showing = (data: string, index: number): QrDisplay => {
  const lifetimeSeconds = lifetimeOf(index)

  return QrDisplay.Showing({
    data,
    index,
    secondsRemaining: lifetimeSeconds,
    lifetimeSeconds,
  })
}

const afterCode = (qr: QrDisplay, data: string): QrDisplay =>
  QrDisplay.match(qr, {
    Waiting: () => showing(data, FIRST_QR_INDEX),
    Showing: ({ index }) => showing(data, index + 1),
  })

const isCountingDown = (qr: QrDisplay): boolean =>
  QrDisplay.matchOrElse<boolean>(
    qr,
    { Showing: ({ secondsRemaining }) => secondsRemaining > 0 },
    () => false,
  )

const afterTick = (qr: QrDisplay): QrDisplay =>
  QrDisplay.matchOrElse<QrDisplay>(
    qr,
    {
      Showing: current =>
        modifyFields(current, {
          secondsRemaining: seconds => Math.max(0, seconds - 1),
        }),
    },
    () => qr,
  )

const codeIndexOf = (qr: QrDisplay): number =>
  QrDisplay.matchOrElse<number>(
    qr,
    { Showing: ({ index }) => index },
    () => NO_QR_INDEX,
  )

const isRequestInFlight = (pairingCode: PairingCode): boolean =>
  PairingCode.matchOrElse<boolean>(
    pairingCode,
    { Requesting: () => true, Renewing: () => true },
    () => false,
  )

const isRequestingFor = (
  pairingCode: PairingCode,
  phoneNumber: string,
): boolean =>
  PairingCode.matchOrElse<boolean>(
    pairingCode,
    { Requesting: requesting => requesting.phoneNumber === phoneNumber },
    () => false,
  )

/** A code that was issued, requested or refused for a number is asked for again on the next connection, with the same number. */
const afterNewConnection = (pairingCode: PairingCode): PairingCode =>
  PairingCode.matchOrElse<PairingCode>(
    pairingCode,
    {
      Requesting: ({ phoneNumber }) => PairingCode.Renewing({ phoneNumber }),
      Issued: ({ phoneNumber }) => PairingCode.Renewing({ phoneNumber }),
      Failed: ({ phoneNumber }) => PairingCode.Renewing({ phoneNumber }),
    },
    () => pairingCode,
  )

// MODEL

export const Model = Schema.Struct({
  qr: QrDisplay,
  phoneNumber: Field(Schema.String),
  pairingCode: PairingCode,
  copyStatus: CopyStatus,
  isPhonePanelOpen: Schema.Boolean,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  qr: QrDisplay.Waiting(),
  phoneNumber: NotValidated({ value: '' }),
  pairingCode: PairingCode.Idle(),
  copyStatus: CopyStatus.Idle(),
  isPhonePanelOpen: false,
})

// MESSAGE

export const Message = defineMessageUnion({
  Ticked: {},
  ClickedRefresh: {},
  UpdatedPhoneNumber: { value: Schema.String },
  ClickedGetCode: {},
  SucceededRequestPairingCode: {
    phoneNumber: Schema.String,
    code: Schema.String,
  },
  FailedRequestPairingCode: {
    phoneNumber: Schema.String,
    reason: Schema.String,
  },
  ClickedCopyCode: {},
  SucceededCopyPairingCode: {},
  FailedCopyPairingCode: {},
  ToggledPhonePanel: { isOpen: Schema.Boolean },
})
export type Message = typeof Message.Type

/** What the parent must act on: the person wants a new code, which means a new connection. */
export const OutMessage = defineTaggedUnion({
  RequestedRefresh: {},
})
export type OutMessage = typeof OutMessage.Type

// COMMAND

type RequestFailure = SendError | ManagedResource.ResourceNotAvailable

const describeFailure = (failure: RequestFailure): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', () => NOT_READY_TO_PAIR),
    Match.tag('SendError', ({ message }) => message),
    Match.exhaustive,
  )

const describeDefect = (defect: unknown): string =>
  Predicate.isError(defect) ? defect.message : globalThis.String(defect)

const recoverWith =
  <Failed>(onFailure: (reason: string) => Failed) =>
  <Succeeded, R>(
    effect: Effect.Effect<Succeeded, RequestFailure, R>,
  ): Effect.Effect<Succeeded | Failed, never, R> =>
    effect.pipe(
      Effect.catch(failure =>
        Effect.succeed(onFailure(describeFailure(failure))),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(onFailure(describeDefect(defect))),
      ),
    )

/** Asks the phone behind `phoneNumber` to link this device, through the connection the session holds. The server only answers while the connection is pairing. */
export const RequestPairingCode = Command.define('RequestPairingCode', {
  args: { phoneNumber: Schema.String },
  messages: [
    Message.SucceededRequestPairingCode,
    Message.FailedRequestPairingCode,
  ],
  execute: ({ phoneNumber }) =>
    Session.get.pipe(
      Effect.flatMap(({ client }) => client.requestPairingCode(phoneNumber)),
      Effect.map(code =>
        Message.SucceededRequestPairingCode({ phoneNumber, code }),
      ),
      recoverWith(reason =>
        Message.FailedRequestPairingCode({ phoneNumber, reason }),
      ),
    ),
})

export const CopyPairingCode = Command.define('CopyPairingCode', {
  args: { code: Schema.String },
  messages: [Message.SucceededCopyPairingCode, Message.FailedCopyPairingCode],
  execute: ({ code }) =>
    Effect.gen(function* () {
      const clipboard = yield* Clipboard.Clipboard
      yield* clipboard.writeString(code)
      return Message.SucceededCopyPairingCode()
    }).pipe(
      Effect.catch(() => Effect.succeed(Message.FailedCopyPairingCode())),
      Effect.catchDefect(() => Effect.succeed(Message.FailedCopyPairingCode())),
      Effect.provide(Clipboard.layer),
    ),
})

// UPDATE

type Requirements = SessionService

type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage,
  Requirements
>

type PlainUpdateReturn = Update.Return<Model, Message, Requirements>

const requestCode = (model: Model): UpdateReturn =>
  isRequestInFlight(model.pairingCode)
    ? { model }
    : Option.match(digitsOf(model.phoneNumber.value), {
        onNone: () => ({ model }),
        onSome: phoneNumber => ({
          model: modifyFields(model, {
            pairingCode: () => PairingCode.Requesting({ phoneNumber }),
            copyStatus: () => CopyStatus.Idle(),
          }),
          commands: [RequestPairingCode({ phoneNumber })],
        }),
      })

const copyCode = (model: Model): UpdateReturn =>
  PairingCode.matchOrElse<UpdateReturn>(
    model.pairingCode,
    {
      Issued: ({ code }) => ({ model, commands: [CopyPairingCode({ code })] }),
    },
    () => ({ model }),
  )

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    Ticked: () =>
      isCountingDown(model.qr)
        ? { model: modifyFields(model, { qr: afterTick }) }
        : { model },

    ClickedRefresh: () => ({
      model,
      outMessage: OutMessage.RequestedRefresh(),
    }),

    UpdatedPhoneNumber: ({ value }) => ({
      model: modifyFields(model, {
        phoneNumber: () => validatePhoneNumber(value),
      }),
    }),

    ClickedGetCode: () => requestCode(model),

    SucceededRequestPairingCode: ({ phoneNumber, code }) =>
      isRequestingFor(model.pairingCode, phoneNumber)
        ? {
            model: modifyFields(model, {
              pairingCode: () => PairingCode.Issued({ phoneNumber, code }),
              copyStatus: () => CopyStatus.Idle(),
            }),
          }
        : { model },

    FailedRequestPairingCode: ({ phoneNumber, reason }) =>
      isRequestingFor(model.pairingCode, phoneNumber)
        ? {
            model: modifyFields(model, {
              pairingCode: () => PairingCode.Failed({ phoneNumber, reason }),
            }),
          }
        : { model },

    ClickedCopyCode: () => copyCode(model),

    SucceededCopyPairingCode: () => ({
      model: modifyFields(model, { copyStatus: () => CopyStatus.Copied() }),
    }),

    FailedCopyPairingCode: () => ({
      model: modifyFields(model, { copyStatus: () => CopyStatus.Failed() }),
    }),

    ToggledPhonePanel: ({ isOpen }) => ({
      model: modifyFields(model, { isPhonePanelOpen: () => isOpen }),
    }),
  })

/** A fresh code from the connection: shown with the next index and its lifetime, the countdown restarted. */
export const receiveQrCode = (model: Model, qr: string): PlainUpdateReturn => ({
  model: modifyFields(model, { qr: current => afterCode(current, qr) }),
})

/** The parent calls it when a new connection attempt starts: the QR waits for the new connection's first code, and an issued or requested pairing code is renewed once it pairs. */
export const informConnecting = (model: Model): PlainUpdateReturn => ({
  model: modifyFields(model, {
    qr: () => QrDisplay.Waiting(),
    pairingCode: afterNewConnection,
    copyStatus: () => CopyStatus.Idle(),
  }),
})

/** The parent calls it when the connection is pairing: a code being renewed is requested again. */
export const informPairing = (model: Model): PlainUpdateReturn =>
  PairingCode.matchOrElse<PlainUpdateReturn>(
    model.pairingCode,
    {
      Renewing: ({ phoneNumber }) => ({
        model: modifyFields(model, {
          pairingCode: () => PairingCode.Requesting({ phoneNumber }),
        }),
        commands: [RequestPairingCode({ phoneNumber })],
      }),
    },
    () => ({ model }),
  )

// SUBSCRIPTION

/** The countdown runs only while a code is showing with seconds left. The index is a dependency too, so every new code starts its first full second. */
export const subscriptions = Subscription.make<Model, Message>()(entry => ({
  countdown: entry(
    { isCountingDown: Schema.Boolean, codeIndex: Schema.Int },
    {
      modelToDependencies: model => ({
        isCountingDown: isCountingDown(model.qr),
        codeIndex: codeIndexOf(model.qr),
      }),
      dependenciesToStream: ({ isCountingDown: isRunning }) =>
        Stream.when(
          Stream.tick(Duration.seconds(1)).pipe(
            Stream.drop(1),
            Stream.map(() => Message.Ticked()),
          ),
          Effect.sync(() => isRunning),
        ),
    },
  ),
}))

// VIEW

export type ViewInputs = Readonly<{
  session: SessionState
}>

const SCAN_INSTRUCTIONS =
  'Open WhatsApp on your phone, go to Settings, Linked devices, Link a device, and scan this code.'

const QR_ARIA_LABEL = 'QR code to link this browser'

const MUTED_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const FAILURE_CLASS_NAME = 'text-xs/relaxed text-destructive'

const CODE_GROUP_SIZE = 4

const darkModulePath = (
  matrix: ReadonlyArray<ReadonlyArray<boolean>>,
): string =>
  pipe(
    matrix,
    Array.flatMap((row, y) =>
      Array.filterMap(row, (isDark, x) =>
        isDark ? Result.succeed(`M${x} ${y}h1v1h-1z`) : Result.failVoid,
      ),
    ),
    Array.join(''),
  )

const qrCode = (data: string, h: HtmlBuilder<Message>): Html => {
  const { size, data: matrix } = encode(data, { ecc: 'M', border: 0 })

  return h.svg(
    [
      h.Role('img'),
      h.AriaLabel(QR_ARIA_LABEL),
      h.Xmlns('http://www.w3.org/2000/svg'),
      h.ViewBox(`0 0 ${size} ${size}`),
      h.ShapeRendering('crispEdges'),
      h.Class('size-48 rounded-md bg-white p-3 sm:size-56'),
    ],
    [h.path([h.D(darkModulePath(matrix)), h.Class('fill-black')])],
  )
}

const waitingLabel = (session: SessionState): string =>
  SessionState.matchOrElse<string>(
    session,
    { Pairing: () => 'Getting a code' },
    () => describe(session),
  )

const media = (
  model: Model,
  session: SessionState,
  h: HtmlBuilder<Message>,
): Html =>
  SessionState.matchOrElse<Html>(
    session,
    {
      Pairing: () =>
        QrDisplay.match<Html>(model.qr, {
          Waiting: () =>
            Spinner.view({ size: 'lg', label: waitingLabel(session) }, h),
          Showing: ({ data }) => qrCode(data, h),
        }),
      Expired: () => Icon.qrCode('size-10 text-muted-foreground'),
      Failed: () => Icon.qrCode('size-10 text-muted-foreground'),
      Replaced: () => Icon.qrCode('size-10 text-muted-foreground'),
      Reconnecting: () => Icon.qrCode('size-10 text-muted-foreground'),
    },
    () => Spinner.view({ size: 'lg', label: waitingLabel(session) }, h),
  )

const description = (model: Model, session: SessionState): string =>
  SessionState.matchOrElse<string>(
    session,
    {
      Pairing: () =>
        QrDisplay.match<string>(model.qr, {
          Waiting: () => 'Getting a code from WhatsApp…',
          Showing: () => SCAN_INSTRUCTIONS,
        }),
      Expired: () => 'The code expired. Get a new one.',
      Replaced: () =>
        'WhatsApp is open in another browser or app. Reconnect to use it here.',
      Reconnecting: () => 'Reconnecting…',
    },
    () => describe(session),
  )

const refreshButton = (label: string, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'outline',
      size: 'sm',
      onClick: Message.ClickedRefresh(),
      children: [Icon.refreshCw(''), label],
    },
    h,
  )

const countdown = (
  qr: Extract<QrDisplay, { _tag: 'Showing' }>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  Progress.view(
    {
      id: 'chat-link-qr-countdown',
      value: qr.secondsRemaining,
      max: qr.lifetimeSeconds,
      label: ['The code refreshes in'],
      valueLabel: [`${qr.secondsRemaining}s`],
      valueText: (value, max) => `${value} of ${max} seconds left`,
    },
    h,
  ),
  qr.secondsRemaining > 0
    ? h.empty
    : h.p(
        [h.Role('status'), h.Class(MUTED_CLASS_NAME)],
        ['Getting a new code…'],
      ),
  refreshButton('Refresh', h),
]

const actions = (
  model: Model,
  session: SessionState,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  SessionState.matchOrElse<ReadonlyArray<Html>>(
    session,
    {
      Pairing: () =>
        QrDisplay.match<ReadonlyArray<Html>>(model.qr, {
          Waiting: () => [],
          Showing: qr => countdown(qr, h),
        }),
      Expired: () => [refreshButton('Refresh', h)],
      Failed: () => [refreshButton('Try again', h)],
      Replaced: () => [refreshButton('Reconnect', h)],
    },
    () => [],
  )

const errorSlot = (field: Field<string>) =>
  FieldValidation.match(field, {
    onNotValidated: () => ({}),
    onValidating: () => ({}),
    onValid: () => ({}),
    onInvalid: ({ errors }) => ({ error: [Array.headNonEmpty(errors)] }),
  })

const submitOnEnter = (key: string): Option.Option<Message> =>
  Match.value(key).pipe(
    Match.when('Enter', () => Option.some(Message.ClickedGetCode())),
    Match.orElse(() => Option.none()),
  )

const getCodeButton = (model: Model, h: HtmlBuilder<Message>): Html =>
  PairingCode.matchOrElse<Html>(
    model.pairingCode,
    {
      Requesting: () =>
        Button.view(
          {
            isDisabled: true,
            children: [
              Spinner.view({ size: 'sm', label: 'Requesting a code' }, h),
              'Requesting…',
            ],
          },
          h,
        ),
    },
    () =>
      Button.view(
        {
          onClick: Message.ClickedGetCode(),
          isDisabled:
            !isValid(phoneNumberRules)(model.phoneNumber) ||
            isRequestInFlight(model.pairingCode),
          children: ['Get code'],
        },
        h,
      ),
  )

const copyLabel = (status: CopyStatus): string =>
  CopyStatus.match(status, {
    Idle: () => 'Copy',
    Copied: () => 'Copied',
    Failed: () => 'Copy failed',
  })

const copyButton = (status: CopyStatus, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'outline',
      size: 'sm',
      onClick: Message.ClickedCopyCode(),
      children: [
        CopyStatus.match<Html>(status, {
          Idle: () => h.empty,
          Copied: () => Icon.check(''),
          Failed: () => h.empty,
        }),
        copyLabel(status),
      ],
    },
    h,
  )

const codeBoxes = (code: string, h: HtmlBuilder<Message>): Html => {
  const boxes = pipe(
    code,
    String.split(''),
    Array.map(character =>
      Kbd.view({ className: 'h-9 w-7 text-base', children: [character] }, h),
    ),
  )

  return h.div(
    [
      h.Role('group'),
      h.AriaLabel(`Pairing code ${code}`),
      h.Class('flex items-center gap-1'),
    ],
    pipe(
      boxes,
      Array.insertAt(CODE_GROUP_SIZE, h.span([h.AriaHidden(true)], ['-'])),
      Option.getOrElse(() => boxes),
    ),
  )
}

const pairingResult = (model: Model, h: HtmlBuilder<Message>): Html =>
  PairingCode.match<Html>(model.pairingCode, {
    Idle: () => h.empty,
    Requesting: () => h.empty,
    Renewing: () =>
      h.p(
        [h.Role('status'), h.Class(MUTED_CLASS_NAME)],
        ['Getting a new code…'],
      ),
    Issued: ({ phoneNumber, code }) =>
      h.div(
        [h.Role('status'), h.Class('flex flex-col gap-2')],
        [
          h.p(
            [h.Class(MUTED_CLASS_NAME)],
            [
              `Enter this code in WhatsApp on +${phoneNumber}: Linked devices, Link with phone number.`,
            ],
          ),
          h.div(
            [h.Class('flex flex-wrap items-center gap-3')],
            [codeBoxes(code, h), copyButton(model.copyStatus, h)],
          ),
        ],
      ),
    Failed: ({ reason }) =>
      h.p([h.Role('alert'), h.Class(FAILURE_CLASS_NAME)], [reason]),
  })

const phonePanel = (model: Model, h: HtmlBuilder<Message>): Html =>
  Disclosure.accordion(
    {
      className: 'mt-2 text-left',
      children: [
        Disclosure.view(
          {
            id: 'chat-link-phone-panel',
            isOpen: model.isPhonePanelOpen,
            onToggle: isOpen => Message.ToggledPhonePanel({ isOpen }),
            label: ['Link with phone number instead'],
            children: [
              h.div(
                [h.Class('flex flex-col gap-4')],
                [
                  InputGroup.view(
                    {
                      id: 'chat-link-phone-number',
                      type: 'tel',
                      value: model.phoneNumber.value,
                      onInput: value => Message.UpdatedPhoneNumber({ value }),
                      placeholder: '54 9 11 1234 5678',
                      label: ['WhatsApp number'],
                      description: [
                        'The number your phone is registered with, with the country code.',
                      ],
                      inlineStart: [InputGroup.text({ children: ['+'] }, h)],
                      inputAttributes: [
                        h.OnKeyDownPreventDefault(submitOnEnter),
                      ],
                      ...errorSlot(model.phoneNumber),
                    },
                    h,
                  ),
                  h.div([], [getCodeButton(model, h)]),
                  pairingResult(model, h),
                ],
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { session }, h) =>
    Empty.view(
      {
        className: 'max-w-md',
        children: [
          Empty.header(
            {
              children: [
                Empty.media({ children: [media(model, session, h)] }, h),
                Empty.title(
                  { children: ['Link Robotina to your WhatsApp'] },
                  h,
                ),
                Empty.description(
                  { children: [description(model, session)] },
                  h,
                ),
              ],
            },
            h,
          ),
          Empty.content(
            {
              children: [...actions(model, session, h), phonePanel(model, h)],
            },
            h,
          ),
        ],
      },
      h,
    ),
)
