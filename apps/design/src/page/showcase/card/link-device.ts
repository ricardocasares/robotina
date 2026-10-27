import {
  Array,
  Duration,
  Effect,
  Option,
  Random,
  Schema,
  Stream,
  pipe,
} from 'effect'
import { Command, Submodel, Subscription, type Update } from 'foldkit'
import { type Html, type HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Button, Card, Icon, Kbd, Progress } from '@robotina/ui'

// DOMAIN

const COUNTDOWN_SECONDS = 60

const INITIAL_SESSION_ID = 1_048_576

const MAX_SESSION_ID = 2_147_483_647

const GRID_SIZE = 21

const FINDER_SIZE = 7

const PAIRING_CODE_LENGTH = 8

const PAIRING_CODE_GROUP_LENGTH = 4

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const DATA_MODULE_DENSITY_PERCENT = 46

type Finder = Readonly<{ column: number; row: number }>

const FINDERS: ReadonlyArray<Finder> = [
  { column: 0, row: 0 },
  { column: GRID_SIZE - FINDER_SIZE, row: 0 },
  { column: 0, row: GRID_SIZE - FINDER_SIZE },
]

const CopyStatus = defineTaggedUnion({
  Idle: {},
  Copied: {},
  Failed: {},
})
type CopyStatus = typeof CopyStatus.Type

const mixBits = (value: number): number => {
  const first = Math.imul(value ^ (value >>> 16), 0x85ebca6b)
  const second = Math.imul(first ^ (first >>> 13), 0xc2b2ae35)
  return (second ^ (second >>> 16)) >>> 0
}

const hashInteger = (seed: number, salt: number): number =>
  mixBits(seed + Math.imul(salt + 1, 0x9e3779b1))

export const pairingCode = (sessionId: number): string =>
  pipe(
    Array.makeBy(PAIRING_CODE_LENGTH, position =>
      PAIRING_ALPHABET.charAt(
        hashInteger(sessionId, position) % PAIRING_ALPHABET.length,
      ),
    ),
    Array.join(''),
  )

const isNearFinder = (finder: Finder, column: number, row: number): boolean => {
  const localColumn = column - finder.column
  const localRow = row - finder.row

  return (
    localColumn >= -1 &&
    localColumn <= FINDER_SIZE &&
    localRow >= -1 &&
    localRow <= FINDER_SIZE
  )
}

const isFinderModuleDark = (localColumn: number, localRow: number): boolean => {
  const isInsideFinder =
    localColumn >= 0 &&
    localColumn < FINDER_SIZE &&
    localRow >= 0 &&
    localRow < FINDER_SIZE
  const isOnRing =
    localColumn === 0 ||
    localColumn === FINDER_SIZE - 1 ||
    localRow === 0 ||
    localRow === FINDER_SIZE - 1
  const isInCore =
    localColumn >= 2 && localColumn <= 4 && localRow >= 2 && localRow <= 4

  return isInsideFinder && (isOnRing || isInCore)
}

const maybeTimingModuleAt = (
  column: number,
  row: number,
): Option.Option<boolean> => {
  const isBetweenFinders = (position: number): boolean =>
    position > FINDER_SIZE && position < GRID_SIZE - FINDER_SIZE - 1

  if (row === FINDER_SIZE - 1 && isBetweenFinders(column)) {
    return Option.some(column % 2 === 0)
  } else if (column === FINDER_SIZE - 1 && isBetweenFinders(row)) {
    return Option.some(row % 2 === 0)
  } else {
    return Option.none()
  }
}

const isModuleDark = (
  sessionId: number,
  column: number,
  row: number,
): boolean =>
  Option.match(
    Array.findFirst(FINDERS, finder => isNearFinder(finder, column, row)),
    {
      onSome: finder =>
        isFinderModuleDark(column - finder.column, row - finder.row),
      onNone: () =>
        Option.getOrElse(maybeTimingModuleAt(column, row), () => {
          const hash = hashInteger(sessionId, row * GRID_SIZE + column)
          return hash % 100 < DATA_MODULE_DENSITY_PERCENT
        }),
    },
  )

export const modulesPath = (sessionId: number): string =>
  pipe(
    Array.makeBy(GRID_SIZE * GRID_SIZE, index => ({
      column: index % GRID_SIZE,
      row: Math.floor(index / GRID_SIZE),
    })),
    Array.filter(({ column, row }) => isModuleDark(sessionId, column, row)),
    Array.map(({ column, row }) => `M${column} ${row}h1v1h-1z`),
    Array.join(''),
  )

// MODEL

export const Model = Schema.Struct({
  sessionId: Schema.Number,
  secondsRemaining: Schema.Number,
  copyStatus: CopyStatus,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  sessionId: INITIAL_SESSION_ID,
  secondsRemaining: COUNTDOWN_SECONDS,
  copyStatus: CopyStatus.Idle(),
})

// MESSAGE

export const Message = defineMessageUnion({
  ClickedCopyPairingCode: {},
  SucceededCopyPairingCode: {},
  FailedCopyPairingCode: {},
  ClickedRefreshNow: {},
  Ticked: {},
  CompletedGenerateSessionId: { sessionId: Schema.Number },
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
    Effect.tryPromise({
      try: () => navigator.clipboard.writeText(code),
      catch: () => new Error('Failed to copy the pairing code'),
    }).pipe(
      Effect.as(Message.SucceededCopyPairingCode()),
      Effect.catch(() => Effect.succeed(Message.FailedCopyPairingCode())),
    ),
})

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedCopyPairingCode: () => ({
      model,
      commands: [CopyPairingCode({ code: pairingCode(model.sessionId) })],
    }),

    SucceededCopyPairingCode: () => ({
      model: modifyFields(model, { copyStatus: () => CopyStatus.Copied() }),
    }),

    FailedCopyPairingCode: () => ({
      model: modifyFields(model, { copyStatus: () => CopyStatus.Failed() }),
    }),

    ClickedRefreshNow: () => ({
      model,
      commands: [GenerateSessionId()],
    }),

    Ticked: () => {
      if (model.secondsRemaining > 1) {
        return {
          model: modifyFields(model, {
            secondsRemaining: seconds => seconds - 1,
          }),
        }
      } else if (model.secondsRemaining === 1) {
        return {
          model: modifyFields(model, { secondsRemaining: () => 0 }),
          commands: [GenerateSessionId()],
        }
      } else {
        return { model }
      }
    },

    CompletedGenerateSessionId: ({ sessionId }) => ({
      model: modifyFields(model, {
        sessionId: () => sessionId,
        secondsRemaining: () => COUNTDOWN_SECONDS,
        copyStatus: () => CopyStatus.Idle(),
      }),
    }),
  })

// SUBSCRIPTION

export const subscriptions = Subscription.make<Model, Message>()(entry => ({
  countdown: entry(
    { sessionId: Schema.Number },
    {
      modelToDependencies: model => ({ sessionId: model.sessionId }),
      dependenciesToStream: () =>
        Stream.tick(Duration.seconds(1)).pipe(
          Stream.drop(1),
          Stream.map(() => Message.Ticked()),
        ),
    },
  ),
}))

// VIEW

const STEPS: ReadonlyArray<Readonly<{ id: string; text: string }>> = [
  { id: 'open-whatsapp', text: 'Open WhatsApp on your phone' },
  { id: 'linked-devices', text: 'Go to Settings, then Linked devices' },
  { id: 'link-a-device', text: 'Tap Link a device and scan this code' },
]

const copyLabel = (status: CopyStatus): string =>
  CopyStatus.match(status, {
    Idle: () => 'Copy',
    Copied: () => 'Copied',
    Failed: () => 'Copy failed',
  })

const qrCode = (sessionId: number, h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class(
        'mx-auto flex size-44 items-center justify-center rounded-lg border bg-background p-3',
      ),
    ],
    [
      h.svg(
        [
          h.Id('link-device-qr'),
          h.Role('img'),
          h.AriaLabel('QR code placeholder'),
          h.ViewBox(`0 0 ${GRID_SIZE} ${GRID_SIZE}`),
          h.ShapeRendering('crispEdges'),
          h.Class('size-full fill-foreground'),
        ],
        [h.path([h.D(modulesPath(sessionId))])],
      ),
    ],
  )

const KEY_CLASS_NAME = 'h-6 min-w-6 font-mono text-xs'

const pairingCodeKeys = (
  code: string,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => {
  const keyAt = (position: number): Html =>
    Kbd.view(
      { className: KEY_CLASS_NAME, children: [code.charAt(position)] },
      h,
    )

  return [
    ...Array.makeBy(PAIRING_CODE_GROUP_LENGTH, keyAt),
    h.span([h.Class('text-muted-foreground')], ['-']),
    ...Array.makeBy(PAIRING_CODE_LENGTH - PAIRING_CODE_GROUP_LENGTH, offset =>
      keyAt(PAIRING_CODE_GROUP_LENGTH + offset),
    ),
  ]
}

const pairingCodeRow = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col gap-2')],
    [
      h.span(
        [h.Class('text-muted-foreground')],
        ['Or enter this code on your phone'],
      ),
      h.div(
        [h.Class('flex flex-wrap items-center justify-between gap-2')],
        [
          h.div(
            [
              h.Id('link-device-code'),
              h.Role('group'),
              h.AriaLabel('Pairing code'),
              h.Class('flex items-center gap-1'),
            ],
            [
              Kbd.group(
                {
                  className: 'gap-1',
                  children: pairingCodeKeys(pairingCode(model.sessionId), h),
                },
                h,
              ),
            ],
          ),
          Button.view(
            {
              onClick: Message.ClickedCopyPairingCode(),
              variant: 'outline',
              children: [copyLabel(model.copyStatus)],
            },
            h,
          ),
        ],
      ),
    ],
  )

const stepsList = (h: HtmlBuilder<Message>): Html =>
  h.ol(
    [h.Class('flex list-decimal flex-col gap-1 pl-4 text-muted-foreground')],
    Array.map(STEPS, step => h.keyed('li')(step.id, [], [step.text])),
  )

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      className: 'w-full',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Link a device'] }, h),
              Card.description(
                {
                  children: [
                    'Scan the code with WhatsApp on your phone to sign in here.',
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
              qrCode(model.sessionId, h),
              Progress.view(
                {
                  id: 'link-device-countdown',
                  value: model.secondsRemaining,
                  max: COUNTDOWN_SECONDS,
                  label: ['Code expires in'],
                  valueLabel: [`${model.secondsRemaining}s`],
                  valueText: (value, max) => `${value} of ${max} seconds left`,
                },
                h,
              ),
              pairingCodeRow(model, h),
              stepsList(h),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'flex-wrap justify-between gap-2',
            children: [
              h.span(
                [h.Class('text-muted-foreground')],
                ['A new code appears when this one expires.'],
              ),
              Button.view(
                {
                  onClick: Message.ClickedRefreshNow(),
                  variant: 'ghost',
                  children: [Icon.refreshCw(''), 'Refresh now'],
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
