import { Duration, Effect, Random, Schema } from 'effect'
import { Command, Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Badge, Button, Card, Progress, Separator, Spinner } from '@robotina/ui'

// DOMAIN

const MODEL_NAME = 'Qwen 2.5 0.5B'

const MODEL_SIZE_MEGABYTES = 398

const BACKEND = 'WebGPU'

const MIN_CHUNK_MEGABYTES = 18

const MAX_CHUNK_MEGABYTES = 46

const CHUNK_DURATION = Duration.millis(350)

const PREPARATION_DURATION = Duration.millis(1500)

const Status = defineTaggedUnion({
  Idle: {},
  Downloading: { downloadedMegabytes: Schema.Number },
  Preparing: {},
  Ready: {},
})
type Status = typeof Status.Type

const downloadedMegabytes = (status: Status): number =>
  Status.match<number>(status, {
    Idle: () => 0,
    Downloading: downloading => downloading.downloadedMegabytes,
    Preparing: () => MODEL_SIZE_MEGABYTES,
    Ready: () => MODEL_SIZE_MEGABYTES,
  })

// MODEL

export const Model = Schema.Struct({ status: Status })
export type Model = typeof Model.Type

export const init = (): Model => ({ status: Status.Idle() })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedStartDownload: {},
  ClickedCancelDownload: {},
  CompletedWaitForChunk: { megabytes: Schema.Number },
  CompletedWaitForPreparation: {},
  CompletedCancelWaitForChunk: { outcome: Command.Interruptible.Outcome },
  CompletedCancelWaitForPreparation: {
    outcome: Command.Interruptible.Outcome,
  },
})
export type Message = typeof Message.Type

// COMMAND

export const WaitForChunk = Command.define('WaitForChunk', {
  messages: [Message.CompletedWaitForChunk],
  interrupt: true,
  execute: Effect.gen(function* () {
    yield* Effect.sleep(CHUNK_DURATION)
    const megabytes = yield* Random.nextIntBetween(
      MIN_CHUNK_MEGABYTES,
      MAX_CHUNK_MEGABYTES,
    )
    return Message.CompletedWaitForChunk({ megabytes })
  }),
})

export const WaitForPreparation = Command.define('WaitForPreparation', {
  messages: [Message.CompletedWaitForPreparation],
  interrupt: true,
  execute: Effect.sleep(PREPARATION_DURATION).pipe(
    Effect.as(Message.CompletedWaitForPreparation()),
  ),
})

export const CancelWaitForChunk = () =>
  WaitForChunk.Interrupt(outcome =>
    Message.CompletedCancelWaitForChunk({ outcome }),
  )

export const CancelWaitForPreparation = () =>
  WaitForPreparation.Interrupt(outcome =>
    Message.CompletedCancelWaitForPreparation({ outcome }),
  )

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

const goIdle = (model: Model): UpdateReturn => ({
  model: modifyFields(model, { status: () => Status.Idle() }),
})

const receiveChunk = (
  model: Model,
  downloaded: number,
  megabytes: number,
): UpdateReturn => {
  const nextDownloaded = downloaded + megabytes

  return nextDownloaded >= MODEL_SIZE_MEGABYTES
    ? {
        model: modifyFields(model, { status: () => Status.Preparing() }),
        commands: [WaitForPreparation()],
      }
    : {
        model: modifyFields(model, {
          status: () =>
            Status.Downloading({ downloadedMegabytes: nextDownloaded }),
        }),
        commands: [WaitForChunk()],
      }
}

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedStartDownload: () =>
      Status.matchOrElse<UpdateReturn>(
        model.status,
        {
          Downloading: () => ({ model }),
          Preparing: () => ({ model }),
        },
        () => ({
          model: modifyFields(model, {
            status: () => Status.Downloading({ downloadedMegabytes: 0 }),
          }),
          commands: [WaitForChunk()],
        }),
      ),

    ClickedCancelDownload: () =>
      Status.matchOrElse<UpdateReturn>(
        model.status,
        {
          Downloading: () => ({ model, commands: [CancelWaitForChunk()] }),
          Preparing: () => ({ model, commands: [CancelWaitForPreparation()] }),
        },
        () => ({ model }),
      ),

    CompletedWaitForChunk: ({ megabytes }) =>
      Status.matchOrElse<UpdateReturn>(
        model.status,
        {
          Downloading: ({ downloadedMegabytes: downloaded }) =>
            receiveChunk(model, downloaded, megabytes),
        },
        () => ({ model }),
      ),

    CompletedWaitForPreparation: () =>
      Status.matchOrElse<UpdateReturn>(
        model.status,
        {
          Preparing: () => ({
            model: modifyFields(model, { status: () => Status.Ready() }),
          }),
        },
        () => ({ model }),
      ),

    CompletedCancelWaitForChunk: ({ outcome }) =>
      Command.Interruptible.Outcome.match<UpdateReturn>(outcome, {
        Interrupted: () => goIdle(model),
        NotFound: () => ({ model }),
      }),

    CompletedCancelWaitForPreparation: ({ outcome }) =>
      Command.Interruptible.Outcome.match<UpdateReturn>(outcome, {
        Interrupted: () => goIdle(model),
        NotFound: () => ({ model }),
      }),
  })

// VIEW

const statusBadge = (status: Status, h: HtmlBuilder<Message>): Html =>
  Status.match<Html>(status, {
    Idle: () => Badge.view({ variant: 'secondary', children: ['Idle'] }, h),
    Downloading: () =>
      Badge.view({ variant: 'outline', children: ['Downloading'] }, h),
    Preparing: () =>
      Badge.view({ variant: 'outline', children: ['Preparing'] }, h),
    Ready: () => Badge.view({ children: ['Ready'] }, h),
  })

const statusLine = (status: Status, h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class('flex items-center gap-2 text-muted-foreground'),
      h.AriaLive('polite'),
    ],
    Status.match<ReadonlyArray<Html | string>>(status, {
      Idle: () => ['Not loaded. Download the model to chat offline.'],
      Downloading: () => ['Saving the weights to the browser cache.'],
      Preparing: () => [
        Spinner.view({ size: 'sm', label: 'Preparing' }, h),
        `Compiling the model for ${BACKEND}.`,
      ],
      Ready: () => ['Loaded in memory and ready to answer.'],
    }),
  )

const stat = (label: string, value: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col gap-0.5')],
    [
      h.dt([h.Class('text-muted-foreground')], [label]),
      h.dd([h.Class('font-medium')], [value]),
    ],
  )

const statsRow = (h: HtmlBuilder<Message>): Html =>
  h.dl(
    [h.Class('grid grid-cols-3 gap-2')],
    [
      stat('Model', MODEL_NAME, h),
      stat('Size', `${MODEL_SIZE_MEGABYTES} MB`, h),
      stat('Backend', BACKEND, h),
    ],
  )

const isInFlight = (status: Status): boolean =>
  Status.matchOrElse<boolean>(
    status,
    { Downloading: () => true, Preparing: () => true },
    () => false,
  )

const startLabel = (status: Status): string =>
  Status.match<string>(status, {
    Idle: () => 'Start download',
    Downloading: () => 'Downloading…',
    Preparing: () => 'Downloading…',
    Ready: () => 'Download again',
  })

const startButton = (status: Status, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      size: 'sm',
      variant: Status.guards.Ready(status) ? 'outline' : 'default',
      isDisabled: isInFlight(status),
      onClick: Message.ClickedStartDownload(),
      children: [startLabel(status)],
    },
    h,
  )

const cancelButton = (status: Status, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      size: 'sm',
      variant: 'ghost',
      isDisabled: !isInFlight(status),
      onClick: Message.ClickedCancelDownload(),
      children: ['Cancel'],
    },
    h,
  )

export const view = Submodel.defineView<Model, Message>((model, h) => {
  const downloaded = downloadedMegabytes(model.status)

  return Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Agent status'] }, h),
              Card.description(
                { children: ['The model that answers on this device.'] },
                h,
              ),
              Card.action({ children: [statusBadge(model.status, h)] }, h),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-4',
            children: [
              Progress.view(
                {
                  id: 'agent-status-progress',
                  value: downloaded,
                  max: MODEL_SIZE_MEGABYTES,
                  label: [MODEL_NAME],
                  valueLabel: [`${downloaded} / ${MODEL_SIZE_MEGABYTES} MB`],
                  valueText: (value, max) =>
                    `${value} of ${max} megabytes downloaded`,
                },
                h,
              ),
              statusLine(model.status, h),
              Separator.view({}, h),
              statsRow(h),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'justify-end gap-2',
            children: [
              cancelButton(model.status, h),
              startButton(model.status, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )
})
