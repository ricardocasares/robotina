import {
  Array,
  Duration,
  Effect,
  Match,
  Option,
  Random,
  Schema,
  Stream,
  String,
  pipe,
} from 'effect'
import {
  Command,
  FieldValidation,
  Submodel,
  Subscription,
  Update,
} from 'foldkit'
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

import { Clipboard } from '@effect/platform-browser'
import {
  Badge,
  Button,
  Card,
  Icon,
  InputGroup,
  Item,
  Kbd,
  Progress,
  Tabs,
  Typography,
} from '@robotina/ui'

import type { BlockEntry } from '../../../catalogue'
import { mark } from '../../../layout/logo'

export const meta: BlockEntry = {
  slug: 'login',
  title: 'Link device',
  description:
    'The sign-in screen: scan a QR code from WhatsApp, or enter a pairing code.',
}

// DOMAIN

const QR_LIFETIME_SECONDS = 60

const QR_GRID_SIZE = 25

const FINDER_SIZE = 7

const MAX_SESSION_ID = 2_147_483_646

const INITIAL_SESSION_ID = 48_213_907

const PAIRING_CODE_LENGTH = 8

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const COUNTRY_PREFIX = '+55'

const GRID_INDICES: ReadonlyArray<number> = Array.makeBy(
  QR_GRID_SIZE,
  index => index,
)

const FINDER_ORIGINS: ReadonlyArray<Readonly<{ x: number; y: number }>> = [
  { x: 0, y: 0 },
  { x: QR_GRID_SIZE - FINDER_SIZE, y: 0 },
  { x: 0, y: QR_GRID_SIZE - FINDER_SIZE },
]

const mix = (value: number): number => {
  const first = Math.imul(value ^ (value >>> 16), 0x45d9f3b)
  const second = Math.imul(first ^ (first >>> 16), 0x45d9f3b)
  return (second ^ (second >>> 16)) >>> 0
}

const isFinderDark = (localX: number, localY: number): boolean => {
  const isInside =
    localX >= 0 && localX < FINDER_SIZE && localY >= 0 && localY < FINDER_SIZE
  const isRing =
    localX === 0 ||
    localX === FINDER_SIZE - 1 ||
    localY === 0 ||
    localY === FINDER_SIZE - 1
  const isCentre = localX >= 2 && localX <= 4 && localY >= 2 && localY <= 4

  return isInside && (isRing || isCentre)
}

const maybeFinderModule = (x: number, y: number): Option.Option<boolean> =>
  pipe(
    FINDER_ORIGINS,
    Array.findFirst(
      origin =>
        Math.abs(x - (origin.x + 3)) <= 4 && Math.abs(y - (origin.y + 3)) <= 4,
    ),
    Option.map(origin => isFinderDark(x - origin.x, y - origin.y)),
  )

const isModuleDark = (sessionId: number, x: number, y: number): boolean =>
  Option.getOrElse(
    maybeFinderModule(x, y),
    () =>
      mix(
        sessionId ^ Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b),
      ) %
        100 <
      46,
  )

const qrPathData = (sessionId: number): string =>
  pipe(
    GRID_INDICES,
    Array.flatMap(y =>
      pipe(
        GRID_INDICES,
        Array.filter(x => isModuleDark(sessionId, x, y)),
        Array.map(x => `M${x} ${y}h1v1h-1z`),
      ),
    ),
    Array.join(''),
  )

const pairingCodeFor = (sessionId: number, digits: string): string =>
  pipe(
    digits,
    String.split(''),
    Array.reduce(sessionId, (seed, digit) => mix(seed + digit.charCodeAt(0))),
    seed =>
      Array.makeBy(PAIRING_CODE_LENGTH, index =>
        PAIRING_ALPHABET.charAt(mix(seed + index) % PAIRING_ALPHABET.length),
      ),
    Array.join(''),
  )

const LinkMethod = Schema.Literals(['QR code', 'Pairing code'])
type LinkMethod = typeof LinkMethod.Type

const LINK_METHODS: ReadonlyArray<LinkMethod> = ['QR code', 'Pairing code']

const LinkTabs = Tabs.create<LinkMethod>()

const Pairing = defineTaggedUnion({
  Idle: {},
  CodeIssued: { code: Schema.String },
})
type Pairing = typeof Pairing.Type

const CopyStatus = defineTaggedUnion({
  Idle: {},
  Copied: {},
  Failed: {},
})
type CopyStatus = typeof CopyStatus.Type

const phoneNumberRules = makeRules({
  required: 'Enter the number your WhatsApp account uses.',
  rules: [Rule.pattern(/^\d{10,11}$/, 'Use 10 or 11 digits, with no spaces.')],
  isEmpty: value => pipe(value, String.trim, String.isEmpty),
})

const validatePhoneNumber = validate(phoneNumberRules)

// MODEL

export const Model = Schema.Struct({
  linkTabs: Tabs.Model,
  linkMethod: LinkMethod,
  sessionId: Schema.Number,
  secondsRemaining: Schema.Number,
  phoneNumber: Field(Schema.String),
  pairing: Pairing,
  copyStatus: CopyStatus,
  isWhyShown: Schema.Boolean,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  linkTabs: Tabs.init({ id: 'login-link-tabs' }),
  linkMethod: 'QR code',
  sessionId: INITIAL_SESSION_ID,
  secondsRemaining: QR_LIFETIME_SECONDS,
  phoneNumber: NotValidated({ value: '' }),
  pairing: Pairing.Idle(),
  copyStatus: CopyStatus.Idle(),
  isWhyShown: false,
})

// MESSAGE

export const Message = defineMessageUnion({
  GotLinkTabsMessage: { message: Tabs.Message },
  Ticked: {},
  ClickedRefresh: {},
  CompletedGenerateSessionId: { sessionId: Schema.Number },
  UpdatedPhoneNumber: { value: Schema.String },
  ClickedGetCode: {},
  ClickedCopyCode: {},
  SucceededCopyPairingCode: {},
  FailedCopyPairingCode: {},
  ClickedWhyLink: {},
})
export type Message = typeof Message.Type

// COMMAND

export const GenerateSessionId = Command.define('GenerateSessionId', {
  messages: [Message.CompletedGenerateSessionId],
  execute: Random.nextIntBetween(1, MAX_SESSION_ID).pipe(
    Effect.map(sessionId => Message.CompletedGenerateSessionId({ sessionId })),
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
      Effect.provide(Clipboard.layer),
    ),
})

// UPDATE

const foldLinkTabs = Update.foldChild({
  update: LinkTabs.update,
  read: (model: Model) => Option.some(model.linkTabs),
  write: (model, nextLinkTabs) =>
    modifyFields(model, { linkTabs: () => nextLinkTabs }),
  toParentMessage: message => Message.GotLinkTabsMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel => ({
      model: modifyFields(stepModel, { linkMethod: () => value }),
    }),
})

const tick = (model: Model): Update.Return<Model, Message> => {
  if (model.secondsRemaining <= 0) {
    return { model }
  } else if (model.secondsRemaining === 1) {
    return {
      model: modifyFields(model, { secondsRemaining: () => 0 }),
      commands: [GenerateSessionId()],
    }
  } else {
    return {
      model: modifyFields(model, { secondsRemaining: seconds => seconds - 1 }),
    }
  }
}

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotLinkTabsMessage: ({ message: tabsMessage }) =>
      foldLinkTabs(model, tabsMessage),

    Ticked: () => tick(model),

    ClickedRefresh: () => ({ model, commands: [GenerateSessionId()] }),

    CompletedGenerateSessionId: ({ sessionId }) => ({
      model: modifyFields(model, {
        sessionId: () => sessionId,
        secondsRemaining: () => QR_LIFETIME_SECONDS,
      }),
    }),

    UpdatedPhoneNumber: ({ value }) => ({
      model: modifyFields(model, {
        phoneNumber: () => validatePhoneNumber(value),
        pairing: () => Pairing.Idle(),
        copyStatus: () => CopyStatus.Idle(),
      }),
    }),

    ClickedGetCode: () => {
      if (!isValid(phoneNumberRules)(model.phoneNumber)) {
        return { model }
      }

      return {
        model: modifyFields(model, {
          pairing: () =>
            Pairing.CodeIssued({
              code: pairingCodeFor(model.sessionId, model.phoneNumber.value),
            }),
          copyStatus: () => CopyStatus.Idle(),
        }),
      }
    },

    ClickedCopyCode: () =>
      Pairing.matchOrElse<Update.Return<Model, Message>>(
        model.pairing,
        {
          CodeIssued: ({ code }) => ({
            model,
            commands: [CopyPairingCode({ code })],
          }),
        },
        () => ({ model }),
      ),

    SucceededCopyPairingCode: () => ({
      model: modifyFields(model, { copyStatus: () => CopyStatus.Copied() }),
    }),

    FailedCopyPairingCode: () => ({
      model: modifyFields(model, { copyStatus: () => CopyStatus.Failed() }),
    }),

    ClickedWhyLink: () => ({
      model: modifyFields(model, { isWhyShown: isShown => !isShown }),
    }),
  })

// SUBSCRIPTION

export const subscriptions = Subscription.make<Model, Message>()(entry => ({
  countdown: entry(
    {},
    {
      modelToDependencies: () => ({}),
      dependenciesToStream: () =>
        Stream.tick(Duration.seconds(1)).pipe(
          Stream.drop(1),
          Stream.map(Message.Ticked),
        ),
    },
  ),
}))

// VIEW

type Step = Readonly<{
  id: string
  number: string
  title: string
  description: string
}>

const STEPS: ReadonlyArray<Step> = [
  {
    id: 'open-whatsapp',
    number: '1',
    title: 'Open WhatsApp on your phone',
    description: 'Go to Settings, then Linked devices.',
  },
  {
    id: 'link-a-device',
    number: '2',
    title: 'Tap Link a device',
    description: 'Scan the QR code, or choose to link with a phone number.',
  },
  {
    id: 'wait-for-sync',
    number: '3',
    title: 'Wait while your chats sync',
    description: 'They are stored in this browser and nowhere else.',
  },
]

const errorSlot = (field: Field<string>) =>
  FieldValidation.match(field, {
    onNotValidated: () => ({}),
    onValidating: () => ({}),
    onValid: () => ({}),
    onInvalid: ({ errors }) => ({ error: [Array.headNonEmpty(errors)] }),
  })

const qrCode = (sessionId: number, h: HtmlBuilder<Message>): Html =>
  h.svg(
    [
      h.Role('img'),
      h.AriaLabel('QR code to link this browser'),
      h.DataAttribute('session', `${sessionId}`),
      h.Xmlns('http://www.w3.org/2000/svg'),
      h.ViewBox('-1 -1 27 27'),
      h.ShapeRendering('crispEdges'),
      h.Class('size-48 rounded-md bg-background sm:size-52'),
    ],
    [h.path([h.D(qrPathData(sessionId)), h.Class('fill-foreground')])],
  )

const qrPanel = (
  model: Model,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.div(
    [h.Class('flex flex-col gap-4')],
    [
      Card.view(
        {
          className: 'mx-auto w-fit',
          children: [
            Card.content(
              {
                className: 'flex flex-col items-center gap-3',
                children: [
                  qrCode(model.sessionId, h),
                  h.p(
                    [h.Class('text-center text-muted-foreground')],
                    ['Scan it from Linked devices in WhatsApp.'],
                  ),
                ],
              },
              h,
            ),
          ],
        },
        h,
      ),
      Progress.view(
        {
          id: 'login-qr-countdown',
          value: model.secondsRemaining,
          max: QR_LIFETIME_SECONDS,
          label: ['The code refreshes in'],
          valueLabel: [`${model.secondsRemaining}s`],
          valueText: (value, max) => `${value} of ${max} seconds left`,
        },
        h,
      ),
      Button.view(
        {
          variant: 'ghost',
          size: 'sm',
          className: 'self-center',
          onClick: Message.ClickedRefresh(),
          children: ['Refresh'],
        },
        h,
      ),
    ],
  ),
]

const copyLabel = (status: CopyStatus): string =>
  CopyStatus.match(status, {
    Idle: () => 'Copy',
    Copied: () => 'Copied',
    Failed: () => 'Copy failed',
  })

const codeBoxes = (code: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Role('group'),
      h.AriaLabel(`Pairing code ${code}`),
      h.Class('flex items-center gap-1'),
    ],
    pipe(
      code,
      String.split(''),
      Array.map(character =>
        Kbd.view({ className: 'h-9 w-7 text-base', children: [character] }, h),
      ),
      Array.insertAt(PAIRING_CODE_LENGTH / 2, h.span([], ['-'])),
      Option.getOrElse(() => []),
    ),
  )

const pairingCodeResult = (
  model: Model,
  pairing: Pairing,
  h: HtmlBuilder<Message>,
): Html =>
  Pairing.match(pairing, {
    Idle: () => h.empty,
    CodeIssued: ({ code }) =>
      h.div(
        [h.Class('flex flex-col gap-2')],
        [
          h.p(
            [h.Class('text-muted-foreground')],
            [
              `Enter this code in WhatsApp on ${COUNTRY_PREFIX} ${model.phoneNumber.value}.`,
            ],
          ),
          h.div(
            [h.Class('flex flex-wrap items-center gap-3')],
            [
              codeBoxes(code, h),
              Button.view(
                {
                  variant: 'outline',
                  size: 'sm',
                  onClick: Message.ClickedCopyCode(),
                  children: [
                    CopyStatus.match(model.copyStatus, {
                      Idle: () => h.empty,
                      Copied: () => Icon.check(''),
                      Failed: () => h.empty,
                    }),
                    copyLabel(model.copyStatus),
                  ],
                },
                h,
              ),
            ],
          ),
        ],
      ),
  })

const pairingPanel = (
  model: Model,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.div(
    [h.Class('flex flex-col gap-4')],
    [
      InputGroup.view(
        {
          id: 'login-phone-number',
          type: 'tel',
          value: model.phoneNumber.value,
          onInput: value => Message.UpdatedPhoneNumber({ value }),
          placeholder: '11 91234 5678',
          label: ['WhatsApp number'],
          description: ['The number your phone is registered with.'],
          inlineStart: [InputGroup.text({ children: [COUNTRY_PREFIX] }, h)],
          ...errorSlot(model.phoneNumber),
        },
        h,
      ),
      h.div(
        [],
        [
          Button.view(
            {
              onClick: Message.ClickedGetCode(),
              isDisabled: !isValid(phoneNumberRules)(model.phoneNumber),
              children: ['Get code'],
            },
            h,
          ),
        ],
      ),
      pairingCodeResult(model, model.pairing, h),
    ],
  ),
]

const linkPanel = (
  model: Model,
  method: LinkMethod,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Match.value(method).pipe(
    Match.withReturnType<ReadonlyArray<Html>>(),
    Match.when('QR code', () => qrPanel(model, h)),
    Match.when('Pairing code', () => pairingPanel(model, h)),
    Match.exhaustive,
  )

const linkTabs = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.linkTabs.id,
    model: model.linkTabs,
    view: LinkTabs.view,
    viewInputs: {
      tabs: LINK_METHODS,
      selectedValue: model.linkMethod,
      ariaLabel: 'How to link',
      tabToContent: method => [method],
      panelToContent: method => linkPanel(model, method, h),
      className: 'w-full',
      listClassName: 'w-full',
      panelClassName: 'pt-2',
    },
    toParentMessage: message => Message.GotLinkTabsMessage({ message }),
  })

const whyExplanation = (isShown: boolean, h: HtmlBuilder<Message>): Html =>
  isShown
    ? h.p(
        [h.Id('login-why-explanation'), h.Class('text-muted-foreground')],
        [
          'Linking lets this browser read your chats straight from your phone, end-to-end encrypted, the way WhatsApp Web does. Robotina keeps no copy on a server.',
        ],
      )
    : h.empty

const footerLine = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.footer(
    [h.Class('mt-auto flex flex-col items-start gap-1')],
    [
      Button.view(
        {
          variant: 'link',
          size: 'sm',
          className: 'h-auto p-0',
          onClick: Message.ClickedWhyLink(),
          attributes: [
            h.AriaExpanded(model.isWhyShown),
            h.AriaControls('login-why-explanation'),
          ],
          children: ['Why do I need to link?'],
        },
        h,
      ),
      whyExplanation(model.isWhyShown, h),
    ],
  )

const leftPanel = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex min-w-0 flex-col gap-6 p-5 sm:p-8')],
    [
      h.div(
        [h.Class('flex flex-col gap-3')],
        [
          mark('size-9 text-brand', h),
          h.h1([h.Class(Typography.h4)], ['Link Robotina to your WhatsApp']),
          h.p(
            [h.Class(Typography.muted)],
            [
              'Everything runs in your browser. Your messages, contacts and keys never reach our servers.',
            ],
          ),
        ],
      ),
      linkTabs(model, h),
      footerLine(model, h),
    ],
  )

const stepItem = (step: Step, h: HtmlBuilder<Message>): Html =>
  Item.view(
    {
      key: step.id,
      isListItem: true,
      className: 'px-0',
      children: [
        Item.media(
          {
            children: [
              h.span(
                [
                  h.Class(
                    'flex size-6 items-center justify-center rounded-full bg-background text-xs font-medium ring-1 ring-foreground/10',
                  ),
                ],
                [step.number],
              ),
            ],
          },
          h,
        ),
        Item.content(
          {
            children: [
              Item.title({ children: [step.title] }, h),
              Item.description({ children: [step.description] }, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const rightPanel = (h: HtmlBuilder<Message>): Html =>
  h.aside(
    [
      h.AriaLabel('How linking works'),
      h.Class('hidden flex-col gap-6 bg-muted p-8 md:flex'),
    ],
    [
      h.div(
        [h.Class('flex items-center justify-between gap-2')],
        [
          h.h2([h.Class(Typography.large)], ['How linking works']),
          Badge.view({ variant: 'secondary', children: ['Beta'] }, h),
        ],
      ),
      Item.group({ children: Array.map(STEPS, step => stepItem(step, h)) }, h),
    ],
  )

export const view = Submodel.defineView<Model, Message>((model, h) =>
  h.div(
    [h.Class('flex h-full min-h-full w-full bg-background p-4 sm:p-6')],
    [
      h.div(
        [
          h.Class(
            'm-auto grid w-full max-w-4xl overflow-hidden rounded-xl bg-card text-card-foreground ring-1 ring-foreground/10 md:grid-cols-2',
          ),
        ],
        [leftPanel(model, h), rightPanel(h)],
      ),
    ],
  ),
)
