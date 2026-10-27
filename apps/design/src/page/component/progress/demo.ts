import { Duration, Effect, Match, Schema } from 'effect'
import { Command, Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Button, Progress, Spinner } from '@robotina/ui'

// DOMAIN

const MODEL_SIZE_MEGABYTES = 240

const CHUNK_MEGABYTES = 24

const CHUNK_DURATION = Duration.millis(400)

const DownloadStatus = defineTaggedUnion({
  Idle: {},
  Downloading: { downloadedMegabytes: Schema.Number },
  Complete: {},
})
type DownloadStatus = typeof DownloadStatus.Type

const downloadedMegabytes = (status: DownloadStatus): number =>
  DownloadStatus.match<number>(status, {
    Idle: () => 0,
    Downloading: downloading => downloading.downloadedMegabytes,
    Complete: () => MODEL_SIZE_MEGABYTES,
  })

// MODEL

export const Model = Schema.Struct({ downloadStatus: DownloadStatus })
export type Model = typeof Model.Type

export const init = (): Model => ({ downloadStatus: DownloadStatus.Idle() })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedDownloadModel: {},
  CompletedWaitForChunk: {},
})
export type Message = typeof Message.Type

// COMMAND

const WaitForChunk = Command.define('WaitForChunk', {
  messages: [Message.CompletedWaitForChunk],
  execute: Effect.sleep(CHUNK_DURATION).pipe(
    Effect.as(Message.CompletedWaitForChunk()),
  ),
})

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedDownloadModel: () =>
      DownloadStatus.matchOrElse<Update.Return<Model, Message>>(
        model.downloadStatus,
        { Downloading: () => ({ model }) },
        () => ({
          model: modifyFields(model, {
            downloadStatus: () =>
              DownloadStatus.Downloading({ downloadedMegabytes: 0 }),
          }),
          commands: [WaitForChunk()],
        }),
      ),

    CompletedWaitForChunk: () =>
      DownloadStatus.matchOrElse<Update.Return<Model, Message>>(
        model.downloadStatus,
        {
          Downloading: ({ downloadedMegabytes: downloaded }) => {
            const nextDownloaded = downloaded + CHUNK_MEGABYTES

            return nextDownloaded >= MODEL_SIZE_MEGABYTES
              ? {
                  model: modifyFields(model, {
                    downloadStatus: () => DownloadStatus.Complete(),
                  }),
                }
              : {
                  model: modifyFields(model, {
                    downloadStatus: () =>
                      DownloadStatus.Downloading({
                        downloadedMegabytes: nextDownloaded,
                      }),
                  }),
                  commands: [WaitForChunk()],
                }
          },
        },
        () => ({ model }),
      ),
  })

// VIEW

const BAR_CLASS_NAME = 'w-full max-w-sm'

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  Progress.view(
    {
      id: 'progress-basic',
      value: 42,
      label: ['Uploading photos'],
      valueLabel: ['42%'],
      valueText: '42 percent',
      className: BAR_CLASS_NAME,
    },
    h,
  )

const statesDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full max-w-sm flex-col gap-6')],
    [
      Progress.view(
        {
          id: 'progress-loading',
          value: 42,
          label: ['Importing chats'],
          valueLabel: ['42%'],
        },
        h,
      ),
      Progress.view(
        {
          id: 'progress-complete',
          value: 100,
          label: ['Backup'],
          valueLabel: ['Done'],
        },
        h,
      ),
      Progress.view(
        {
          id: 'progress-indeterminate',
          label: ['Looking for your phone'],
          valueText: 'Looking for your phone',
        },
        h,
      ),
    ],
  )

const bareDemo = (h: HtmlBuilder<Message>): Html =>
  Progress.view(
    {
      id: 'progress-bare',
      value: 68,
      ariaLabel: 'Loading conversation',
      className: BAR_CLASS_NAME,
    },
    h,
  )

const downloadButton = (
  status: DownloadStatus,
  h: HtmlBuilder<Message>,
): Html =>
  DownloadStatus.match<Html>(status, {
    Idle: () =>
      Button.view(
        {
          onClick: Message.ClickedDownloadModel(),
          children: ['Download model'],
        },
        h,
      ),
    Downloading: () =>
      Button.view(
        {
          isDisabled: true,
          children: [Spinner.view({}, h), 'Downloading…'],
        },
        h,
      ),
    Complete: () =>
      Button.view(
        {
          onClick: Message.ClickedDownloadModel(),
          variant: 'outline',
          children: ['Download again'],
        },
        h,
      ),
  })

const downloadDemo = (model: Model, h: HtmlBuilder<Message>): Html => {
  const downloaded = downloadedMegabytes(model.downloadStatus)

  return h.div(
    [h.Class('flex w-full max-w-sm flex-col gap-4')],
    [
      Progress.view(
        {
          id: 'progress-download',
          value: downloaded,
          max: MODEL_SIZE_MEGABYTES,
          label: ['Whisper small'],
          valueLabel: [`${downloaded} / ${MODEL_SIZE_MEGABYTES} MB`],
          valueText: (value, max) => `${value} of ${max} megabytes`,
        },
        h,
      ),
      h.div([], [downloadButton(model.downloadStatus, h)]),
    ],
  )
}

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Progress.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('states', () => statesDemo(h)),
      Match.when('bare', () => bareDemo(h)),
      Match.when('download', () => downloadDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
