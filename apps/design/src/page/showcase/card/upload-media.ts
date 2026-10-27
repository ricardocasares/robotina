import {
  Array,
  Duration,
  Effect,
  Match,
  Number,
  Option,
  Random,
  Schema,
  pipe,
} from 'effect'
import { Command, File, Submodel, Update } from 'foldkit'
import { type Html, type HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  Alert,
  Button,
  Card,
  FileDrop,
  Icon,
  Item,
  Progress,
} from '@robotina/ui'

// DOMAIN

const MIN_CHUNK_PERCENT = 12

const MAX_CHUNK_PERCENT = 30

const CHUNK_DURATION = Duration.millis(300)

const COMPLETE_PERCENT = 100

const BYTES_PER_KB = 1024

const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB

const isImage = (file: File.File): boolean =>
  File.mimeType(file).startsWith('image/')

const isAccepted = (file: File.File): boolean =>
  isImage(file) || File.mimeType(file) === 'application/pdf'

const formatFileSize = (bytes: number): string =>
  Match.value(bytes).pipe(
    Match.when(Number.isLessThan(BYTES_PER_KB), () => `${bytes} B`),
    Match.when(
      Number.isLessThan(BYTES_PER_MB),
      () => `${(bytes / BYTES_PER_KB).toFixed(1)} KB`,
    ),
    Match.orElse(() => `${(bytes / BYTES_PER_MB).toFixed(1)} MB`),
  )

const Upload = Schema.Struct({
  id: Schema.Number,
  file: File.File,
  progressPercent: Schema.Number,
})
type Upload = typeof Upload.Type

const isUploaded = (upload: Upload): boolean =>
  upload.progressPercent >= COMPLETE_PERCENT

const Rejection = defineTaggedUnion({
  UnsupportedFiles: { names: Schema.Array(Schema.String) },
  NotFiles: {},
})
type Rejection = typeof Rejection.Type

// MODEL

export const Model = Schema.Struct({
  fileDrop: FileDrop.Model,
  uploads: Schema.Array(Upload),
  nextUploadId: Schema.Number,
  maybeRejection: Schema.Option(Rejection),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  fileDrop: FileDrop.init({ id: 'upload-media-drop' }),
  uploads: [],
  nextUploadId: 0,
  maybeRejection: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotFileDropMessage: { message: FileDrop.Message },
  ClickedRemoveUpload: { uploadId: Schema.Number },
  ClickedDismissRejection: {},
  CompletedWaitForUploadChunk: {
    uploadId: Schema.Number,
    percent: Schema.Number,
  },
  CompletedCancelWaitForUploadChunk: {
    uploadId: Schema.Number,
    outcome: Command.Interruptible.Outcome,
  },
})
export type Message = typeof Message.Type

// COMMAND

export const WaitForUploadChunk = Command.define('WaitForUploadChunk', {
  args: { uploadId: Schema.Number },
  messages: [Message.CompletedWaitForUploadChunk],
  interrupt: {
    keyFields: ['uploadId'],
    toKey: ({ uploadId }) => `${uploadId}`,
  },
  execute: ({ uploadId }) =>
    Effect.gen(function* () {
      yield* Effect.sleep(CHUNK_DURATION)
      const percent = yield* Random.nextIntBetween(
        MIN_CHUNK_PERCENT,
        MAX_CHUNK_PERCENT,
      )
      return Message.CompletedWaitForUploadChunk({ uploadId, percent })
    }),
})

export const CancelWaitForUploadChunk = (uploadId: number) =>
  WaitForUploadChunk.Interrupt({ uploadId }, outcome =>
    Message.CompletedCancelWaitForUploadChunk({ uploadId, outcome }),
  )

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

const queueFiles = (
  model: Model,
  files: ReadonlyArray<File.File>,
): UpdateReturn => {
  const uploads = Array.map(
    Array.filter(files, isAccepted),
    (file, index): Upload => ({
      id: model.nextUploadId + index,
      file,
      progressPercent: 0,
    }),
  )
  const skippedNames = pipe(
    files,
    Array.filter(file => !isAccepted(file)),
    Array.map(File.name),
  )

  return {
    model: modifyFields(model, {
      uploads: Array.appendAll(uploads),
      nextUploadId: Number.sum(uploads.length),
      maybeRejection: () =>
        Array.match(skippedNames, {
          onEmpty: () => Option.none(),
          onNonEmpty: names =>
            Option.some(Rejection.UnsupportedFiles({ names })),
        }),
    }),
    commands: Array.map(uploads, upload =>
      WaitForUploadChunk({ uploadId: upload.id }),
    ),
  }
}

const foldFileDropOutMessage = FileDrop.OutMessage.match<
  Update.Step<Model, Message>
>({
  ReceivedFiles:
    ({ files }) =>
    model =>
      queueFiles(model, files),
  RejectedNonFiles: () => model => ({
    model: modifyFields(model, {
      maybeRejection: () => Option.some(Rejection.NotFiles()),
    }),
  }),
})

const foldFileDrop = Update.foldChild({
  update: FileDrop.update,
  read: (model: Model) => Option.some(model.fileDrop),
  write: (model, nextFileDrop) =>
    modifyFields(model, { fileDrop: () => nextFileDrop }),
  toParentMessage: message => Message.GotFileDropMessage({ message }),
  foldOutMessage: foldFileDropOutMessage,
})

const advanceUpload =
  (uploadId: number, percent: number) =>
  (upload: Upload): Upload =>
    upload.id === uploadId
      ? modifyFields(upload, {
          progressPercent: progress =>
            Math.min(progress + percent, COMPLETE_PERCENT),
        })
      : upload

const receiveChunk = (
  model: Model,
  upload: Upload,
  percent: number,
): UpdateReturn => {
  const nextModel = modifyFields(model, {
    uploads: Array.map(advanceUpload(upload.id, percent)),
  })

  return upload.progressPercent + percent >= COMPLETE_PERCENT
    ? { model: nextModel }
    : {
        model: nextModel,
        commands: [WaitForUploadChunk({ uploadId: upload.id })],
      }
}

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotFileDropMessage: ({ message: fileDropMessage }) =>
      foldFileDrop(model, fileDropMessage),

    ClickedRemoveUpload: ({ uploadId }) => ({
      model: modifyFields(model, {
        uploads: Array.filter(upload => upload.id !== uploadId),
      }),
      commands: pipe(
        model.uploads,
        Array.filter(upload => upload.id === uploadId && !isUploaded(upload)),
        Array.map(upload => CancelWaitForUploadChunk(upload.id)),
      ),
    }),

    ClickedDismissRejection: () => ({
      model: modifyFields(model, { maybeRejection: () => Option.none() }),
    }),

    CompletedWaitForUploadChunk: ({ uploadId, percent }) =>
      Option.match(
        Array.findFirst(model.uploads, upload => upload.id === uploadId),
        {
          onNone: () => ({ model }),
          onSome: upload => receiveChunk(model, upload, percent),
        },
      ),

    CompletedCancelWaitForUploadChunk: () => ({ model }),
  })

// VIEW

const rejectionContent = (
  rejection: Rejection,
): Readonly<{ title: string; description: string }> =>
  Rejection.match<{ title: string; description: string }>(rejection, {
    UnsupportedFiles: ({ names }) => ({
      title: 'Some files were skipped',
      description: `${Array.join(names, ', ')} ${names.length === 1 ? 'is' : 'are'} not an image or a PDF.`,
    }),
    NotFiles: () => ({
      title: 'That was not a file',
      description: 'Drag photos or PDFs from your computer.',
    }),
  })

const rejectionAlert = (
  rejection: Rejection,
  h: HtmlBuilder<Message>,
): Html => {
  const content = rejectionContent(rejection)

  return Alert.view(
    {
      variant: 'destructive',
      icon: Icon.triangleAlert(''),
      title: [content.title],
      description: [content.description],
      action: Button.view(
        {
          variant: 'ghost',
          size: 'icon-xs',
          onClick: Message.ClickedDismissRejection(),
          attributes: [h.AriaLabel('Dismiss')],
          children: [Icon.x('')],
        },
        h,
      ),
    },
    h,
  )
}

const uploadDescription = (upload: Upload): string =>
  isUploaded(upload)
    ? `${formatFileSize(File.size(upload.file))} · Uploaded`
    : `${formatFileSize(File.size(upload.file))} · Uploading ${upload.progressPercent}%`

const uploadRow = (upload: Upload, h: HtmlBuilder<Message>): Html =>
  Item.view(
    {
      key: `${upload.id}`,
      variant: 'outline',
      size: 'sm',
      isListItem: true,
      children: [
        Item.media(
          {
            variant: 'icon',
            children: [
              isImage(upload.file) ? Icon.image('') : Icon.fileText(''),
            ],
          },
          h,
        ),
        Item.content(
          {
            children: [
              Item.title({ children: [File.name(upload.file)] }, h),
              Item.description({ children: [uploadDescription(upload)] }, h),
            ],
          },
          h,
        ),
        Item.actions(
          {
            children: [
              Button.view(
                {
                  variant: 'ghost',
                  size: 'icon-xs',
                  onClick: Message.ClickedRemoveUpload({ uploadId: upload.id }),
                  attributes: [h.AriaLabel(`Remove ${File.name(upload.file)}`)],
                  children: [Icon.x('')],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Item.footer(
          {
            children: [
              Progress.view(
                {
                  id: `upload-media-progress-${upload.id}`,
                  value: upload.progressPercent,
                  ariaLabel: `Upload progress for ${File.name(upload.file)}`,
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

const uploadList = (
  uploads: ReadonlyArray<Upload>,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(uploads, {
    onEmpty: () => h.empty,
    onNonEmpty: nonEmptyUploads =>
      Item.group(
        {
          className: 'gap-2',
          children: Array.map(nonEmptyUploads, upload => uploadRow(upload, h)),
        },
        h,
      ),
  })

const queueFooter = (
  uploads: ReadonlyArray<Upload>,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(uploads, {
    onEmpty: () => h.empty,
    onNonEmpty: nonEmptyUploads =>
      Card.footer(
        {
          children: [
            h.span(
              [h.Class('text-muted-foreground'), h.AriaLive('polite')],
              [
                `${Array.filter(nonEmptyUploads, isUploaded).length} of ${nonEmptyUploads.length} uploaded`,
              ],
            ),
          ],
        },
        h,
      ),
  })

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Upload media'] }, h),
              Card.description(
                { children: ['Photos and PDFs to send in a chat.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-3',
            children: [
              h.submodel({
                slotId: model.fileDrop.id,
                model: model.fileDrop,
                view: FileDrop.view,
                viewInputs: {
                  title: 'Drop photos and PDFs',
                  hint: 'PNG, JPG, WebP or PDF. Other files are skipped.',
                  accept: ['image/*', 'application/pdf'],
                  multiple: true,
                },
                toParentMessage: message =>
                  Message.GotFileDropMessage({ message }),
              }),
              Option.match(model.maybeRejection, {
                onNone: () => h.empty,
                onSome: rejection => rejectionAlert(rejection, h),
              }),
              uploadList(model.uploads, h),
            ],
          },
          h,
        ),
        queueFooter(model.uploads, h),
      ],
    },
    h,
  ),
)
