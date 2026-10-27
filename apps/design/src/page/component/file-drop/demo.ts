import { Array, Match, Number, Option, Schema } from 'effect'
import { File, Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Button, Card, FileDrop, Icon, Item } from '@robotina/ui'

// MODEL

export const Model = Schema.Struct({
  documentsDrop: FileDrop.Model,
  documents: Schema.Array(File.File),
  photosDrop: FileDrop.Model,
  photos: Schema.Array(File.File),
  maybePhotosNotice: Schema.Option(Schema.String),
  disabledDrop: FileDrop.Model,
  attachmentsDrop: FileDrop.Model,
  attachments: Schema.Array(File.File),
  sentBatchCount: Schema.Number,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  documentsDrop: FileDrop.init({ id: 'file-drop-documents' }),
  documents: [],
  photosDrop: FileDrop.init({ id: 'file-drop-photos' }),
  photos: [],
  maybePhotosNotice: Option.none(),
  disabledDrop: FileDrop.init({ id: 'file-drop-disabled' }),
  attachmentsDrop: FileDrop.init({ id: 'file-drop-attachments' }),
  attachments: [],
  sentBatchCount: 0,
})

// MESSAGE

export const Message = defineMessageUnion({
  GotDocumentsDropMessage: { message: FileDrop.Message },
  GotPhotosDropMessage: { message: FileDrop.Message },
  GotDisabledDropMessage: { message: FileDrop.Message },
  GotAttachmentsDropMessage: { message: FileDrop.Message },
  ClickedRemoveDocument: { fileIndex: Schema.Number },
  ClickedRemovePhoto: { fileIndex: Schema.Number },
  ClickedRemoveAttachment: { fileIndex: Schema.Number },
  ClickedSendAttachments: {},
})
export type Message = typeof Message.Type

// UPDATE

const isImage = (file: File.File): boolean => file.type.startsWith('image/')

const isMedia = (file: File.File): boolean =>
  isImage(file) || file.type.startsWith('video/')

const foldDocumentsDropOutMessage = FileDrop.OutMessage.match<
  Update.Step<Model, Message>
>({
  ReceivedFiles:
    ({ files }) =>
    model => ({
      model: modifyFields(model, { documents: Array.appendAll(files) }),
    }),
  RejectedNonFiles: () => model => ({ model }),
})

const foldDocumentsDrop = Update.foldChild({
  update: FileDrop.update,
  read: (model: Model) => Option.some(model.documentsDrop),
  write: (model, nextDocumentsDrop) =>
    modifyFields(model, { documentsDrop: () => nextDocumentsDrop }),
  toParentMessage: message => Message.GotDocumentsDropMessage({ message }),
  foldOutMessage: foldDocumentsDropOutMessage,
})

const foldPhotosDropOutMessage = FileDrop.OutMessage.match<
  Update.Step<Model, Message>
>({
  ReceivedFiles:
    ({ files }) =>
    model => {
      const photos = Array.filter(files, isImage)
      const skippedCount = files.length - photos.length

      return {
        model: modifyFields(model, {
          photos: Array.appendAll(photos),
          maybePhotosNotice: () =>
            skippedCount > 0
              ? Option.some(
                  `${skippedCount} skipped: only images are accepted.`,
                )
              : Option.none(),
        }),
      }
    },
  RejectedNonFiles: () => model => ({
    model: modifyFields(model, {
      maybePhotosNotice: () =>
        Option.some('That was not a file. Drag photos from your computer.'),
    }),
  }),
})

const foldPhotosDrop = Update.foldChild({
  update: FileDrop.update,
  read: (model: Model) => Option.some(model.photosDrop),
  write: (model, nextPhotosDrop) =>
    modifyFields(model, { photosDrop: () => nextPhotosDrop }),
  toParentMessage: message => Message.GotPhotosDropMessage({ message }),
  foldOutMessage: foldPhotosDropOutMessage,
})

const foldDisabledDropOutMessage = FileDrop.OutMessage.match<
  Update.Step<Model, Message>
>({
  ReceivedFiles: () => model => ({ model }),
  RejectedNonFiles: () => model => ({ model }),
})

const foldDisabledDrop = Update.foldChild({
  update: FileDrop.update,
  read: (model: Model) => Option.some(model.disabledDrop),
  write: (model, nextDisabledDrop) =>
    modifyFields(model, { disabledDrop: () => nextDisabledDrop }),
  toParentMessage: message => Message.GotDisabledDropMessage({ message }),
  foldOutMessage: foldDisabledDropOutMessage,
})

const foldAttachmentsDropOutMessage = FileDrop.OutMessage.match<
  Update.Step<Model, Message>
>({
  ReceivedFiles:
    ({ files }) =>
    model => ({
      model: modifyFields(model, {
        attachments: Array.appendAll(Array.filter(files, isMedia)),
      }),
    }),
  RejectedNonFiles: () => model => ({ model }),
})

const foldAttachmentsDrop = Update.foldChild({
  update: FileDrop.update,
  read: (model: Model) => Option.some(model.attachmentsDrop),
  write: (model, nextAttachmentsDrop) =>
    modifyFields(model, { attachmentsDrop: () => nextAttachmentsDrop }),
  toParentMessage: message => Message.GotAttachmentsDropMessage({ message }),
  foldOutMessage: foldAttachmentsDropOutMessage,
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotDocumentsDropMessage: ({ message: dropMessage }) =>
      foldDocumentsDrop(model, dropMessage),
    GotPhotosDropMessage: ({ message: dropMessage }) =>
      foldPhotosDrop(model, dropMessage),
    GotDisabledDropMessage: ({ message: dropMessage }) =>
      foldDisabledDrop(model, dropMessage),
    GotAttachmentsDropMessage: ({ message: dropMessage }) =>
      foldAttachmentsDrop(model, dropMessage),
    ClickedRemoveDocument: ({ fileIndex }) => ({
      model: modifyFields(model, {
        documents: documents => Array.remove(documents, fileIndex),
      }),
    }),
    ClickedRemovePhoto: ({ fileIndex }) => ({
      model: modifyFields(model, {
        photos: photos => Array.remove(photos, fileIndex),
      }),
    }),
    ClickedRemoveAttachment: ({ fileIndex }) => ({
      model: modifyFields(model, {
        attachments: attachments => Array.remove(attachments, fileIndex),
      }),
    }),
    ClickedSendAttachments: () => ({
      model: modifyFields(model, {
        attachments: () => [],
        sentBatchCount: count => count + 1,
      }),
    }),
  })

// VIEW

const frameClassName = 'flex w-full max-w-md flex-col gap-3'

const BYTES_PER_KB = 1024

const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB

const formatFileSize = (bytes: number): string =>
  Match.value(bytes).pipe(
    Match.when(Number.isLessThan(BYTES_PER_KB), () => `${bytes} B`),
    Match.when(
      Number.isLessThan(BYTES_PER_MB),
      () => `${(bytes / BYTES_PER_KB).toFixed(1)} KB`,
    ),
    Match.orElse(() => `${(bytes / BYTES_PER_MB).toFixed(1)} MB`),
  )

const fileKey = (file: File.File): string =>
  `${File.name(file)}:${File.size(file)}:${file.lastModified}`

const fileRow = (
  file: File.File,
  onRemove: Message,
  h: HtmlBuilder<Message>,
): Html =>
  Item.view(
    {
      key: fileKey(file),
      variant: 'outline',
      size: 'sm',
      isListItem: true,
      children: [
        Item.content(
          {
            children: [
              Item.title({ children: [File.name(file)] }, h),
              Item.description(
                { children: [formatFileSize(File.size(file))] },
                h,
              ),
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
                  onClick: onRemove,
                  attributes: [h.AriaLabel(`Remove ${File.name(file)}`)],
                  children: [Icon.x('')],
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

const fileList = (
  files: ReadonlyArray<File.File>,
  toRemoveMessage: (fileIndex: number) => Message,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(files, {
    onEmpty: () => h.empty,
    onNonEmpty: nonEmptyFiles =>
      Item.group(
        {
          className: 'gap-2',
          children: Array.map(nonEmptyFiles, (file, fileIndex) =>
            fileRow(file, toRemoveMessage(fileIndex), h),
          ),
        },
        h,
      ),
  })

const documentsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      h.submodel({
        slotId: model.documentsDrop.id,
        model: model.documentsDrop,
        view: FileDrop.view,
        viewInputs: {
          title: 'Drop files or click to browse',
          hint: 'Any file type. This demo only lists them.',
          multiple: true,
        },
        toParentMessage: message =>
          Message.GotDocumentsDropMessage({ message }),
      }),
      fileList(
        model.documents,
        fileIndex => Message.ClickedRemoveDocument({ fileIndex }),
        h,
      ),
    ],
  )

const photosDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      h.submodel({
        slotId: model.photosDrop.id,
        model: model.photosDrop,
        view: FileDrop.view,
        viewInputs: {
          title: 'Drop photos here',
          hint: 'PNG, JPG or WebP. Other files are skipped.',
          accept: ['image/*'],
          multiple: true,
        },
        toParentMessage: message => Message.GotPhotosDropMessage({ message }),
      }),
      Option.match(model.maybePhotosNotice, {
        onNone: () => h.empty,
        onSome: notice =>
          h.p(
            [h.Class('text-xs text-destructive'), h.AriaLive('polite')],
            [notice],
          ),
      }),
      fileList(
        model.photos,
        fileIndex => Message.ClickedRemovePhoto({ fileIndex }),
        h,
      ),
    ],
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      h.div(
        [h.Class('flex flex-col gap-1')],
        [
          h.span(
            [h.Class('text-xs text-muted-foreground')],
            ['Drag over, forced with data-drag-over'],
          ),
          h.div(
            [h.Class(FileDrop.className()), h.DataAttribute('drag-over', '')],
            [
              h.span(
                [h.Class('text-sm font-medium text-foreground')],
                ['Drop to add'],
              ),
            ],
          ),
        ],
      ),
      h.div(
        [h.Class('flex flex-col gap-1')],
        [
          h.span(
            [h.Class('text-xs text-muted-foreground')],
            ['Disabled, with isDisabled'],
          ),
          h.submodel({
            slotId: model.disabledDrop.id,
            model: model.disabledDrop,
            view: FileDrop.view,
            viewInputs: {
              title: 'Uploads are paused',
              hint: 'Reconnect your device to add files.',
              isDisabled: true,
            },
            toParentMessage: message =>
              Message.GotDisabledDropMessage({ message }),
          }),
        ],
      ),
    ],
  )

const chatDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(frameClassName)],
    [
      Card.view(
        {
          children: [
            Card.header(
              {
                children: [
                  Card.title({ children: ['Send media to Ada Lovelace'] }, h),
                  Card.description(
                    { children: ['Photos and videos, up to 16 MB each.'] },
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
                    slotId: model.attachmentsDrop.id,
                    model: model.attachmentsDrop,
                    view: FileDrop.view,
                    viewInputs: {
                      title: 'Drop photos and videos',
                      hint: 'Or click to browse.',
                      accept: ['image/*', 'video/*'],
                      multiple: true,
                      className: 'min-h-24',
                    },
                    toParentMessage: message =>
                      Message.GotAttachmentsDropMessage({ message }),
                  }),
                  fileList(
                    model.attachments,
                    fileIndex => Message.ClickedRemoveAttachment({ fileIndex }),
                    h,
                  ),
                ],
              },
              h,
            ),
            Card.footer(
              {
                className: 'justify-between border-t',
                children: [
                  h.span(
                    [h.Class('text-muted-foreground'), h.AriaLive('polite')],
                    [`Sent ${model.sentBatchCount} batches`],
                  ),
                  Button.view(
                    {
                      size: 'sm',
                      onClick: Message.ClickedSendAttachments(),
                      isDisabled: Array.isReadonlyArrayEmpty(model.attachments),
                      children: [`Send ${model.attachments.length} files`],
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
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for File Drop.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => documentsDemo(model, h)),
      Match.when('photos', () => photosDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('chat', () => chatDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
