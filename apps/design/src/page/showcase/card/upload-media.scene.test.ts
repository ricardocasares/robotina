import { Interruptible } from 'foldkit/command'
import {
  Command,
  all,
  click,
  dropFiles,
  expect,
  expectAll,
  given,
  role,
  scene,
  selector,
  text,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import {
  CancelWaitForUploadChunk,
  Message,
  WaitForUploadChunk,
  init,
  update,
  view,
} from './upload-media'

const dropZone = selector('[data-slot="file-drop"]')
const fileInput = selector('input[type="file"]')
const uploadRows = all.role('listitem')

const photo = new globalThis.File([new Uint8Array(2_411_724)], 'sunset.png', {
  type: 'image/png',
})
const contract = new globalThis.File(
  [new Uint8Array(184_320)],
  'contract.pdf',
  {
    type: 'application/pdf',
  },
)
const archive = new globalThis.File([new Uint8Array(1024)], 'old-chats.zip', {
  type: 'application/zip',
})

const progressOf = (fileName: string) =>
  role('progressbar', { name: `Upload progress for ${fileName}` })

const receiveChunk = (uploadId: number, percent: number) =>
  Command.resolve(
    WaitForUploadChunk({ uploadId }),
    Message.CompletedWaitForUploadChunk({ uploadId, percent }),
  )

describe('Upload media card', () => {
  test('starts with an empty drop zone that accepts images and PDFs', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Upload media')).toExist(),
      expect(text('Photos and PDFs to send in a chat.')).toExist(),
      expect(text('Drop photos and PDFs')).toExist(),
      expect(fileInput).toHaveAttr('accept', 'image/*,application/pdf'),
      expect(fileInput).toHaveAttr('multiple'),
      expectAll(uploadRows).toBeEmpty(),
      expect(role('alert')).toBeAbsent(),
    )
  })

  test('dropped files are queued with their sizes and progress bars', () => {
    scene(
      { update, view },
      given(init()),
      dropFiles(dropZone, [photo, contract]),
      expectAll(uploadRows).toHaveCount(2),
      expect(text('sunset.png')).toExist(),
      expect(text('2.3 MB · Uploading 0%')).toExist(),
      expect(text('contract.pdf')).toExist(),
      expect(text('180.0 KB · Uploading 0%')).toExist(),
      expect(progressOf('sunset.png')).toHaveAttr('aria-valuenow', '0'),
      expect(text('0 of 2 uploaded')).toExist(),
      Command.expectExact(
        WaitForUploadChunk({ uploadId: 0 }),
        WaitForUploadChunk({ uploadId: 1 }),
      ),
      receiveChunk(0, 100),
      receiveChunk(1, 100),
    )
  })

  test('each queued file advances through its own chunks until uploaded', () => {
    scene(
      { update, view },
      given(init()),
      dropFiles(dropZone, [photo, contract]),
      receiveChunk(0, 40),
      expect(progressOf('sunset.png')).toHaveAttr('aria-valuenow', '40'),
      expect(text('2.3 MB · Uploading 40%')).toExist(),
      expect(progressOf('contract.pdf')).toHaveAttr('aria-valuenow', '0'),
      receiveChunk(1, 100),
      expect(text('180.0 KB · Uploaded')).toExist(),
      expect(text('1 of 2 uploaded')).toExist(),
      receiveChunk(0, 70),
      expect(progressOf('sunset.png')).toHaveAttr('aria-valuenow', '100'),
      expect(progressOf('sunset.png')).toHaveAttr('data-state', 'complete'),
      expect(text('2 of 2 uploaded')).toExist(),
    )
  })

  test('removing a file mid-upload shortens the list and stops its progress', () => {
    scene(
      { update, view },
      given(init()),
      dropFiles(dropZone, [photo, contract]),
      click(role('button', { name: 'Remove sunset.png' })),
      Command.resolve(
        CancelWaitForUploadChunk(0),
        Message.CompletedCancelWaitForUploadChunk({
          uploadId: 0,
          outcome: Interruptible.Outcome.Interrupted(),
        }),
      ),
      expectAll(uploadRows).toHaveCount(1),
      expect(text('sunset.png')).toBeAbsent(),
      expect(text('contract.pdf')).toExist(),
      receiveChunk(1, 100),
      expect(text('1 of 1 uploaded')).toExist(),
    )
  })

  test('removing an uploaded file needs no cancellation', () => {
    scene(
      { update, view },
      given(init()),
      dropFiles(dropZone, [photo]),
      receiveChunk(0, 100),
      click(role('button', { name: 'Remove sunset.png' })),
      expectAll(uploadRows).toBeEmpty(),
      expect(text('1 of 1 uploaded')).toBeAbsent(),
    )
  })

  test('a file that is not an image or a PDF is rejected with an alert', () => {
    scene(
      { update, view },
      given(init()),
      dropFiles(dropZone, [archive, photo]),
      expect(role('alert')).toExist(),
      expect(text('Some files were skipped')).toExist(),
      expect(text('old-chats.zip is not an image or a PDF.')).toExist(),
      expectAll(uploadRows).toHaveCount(1),
      expect(text('old-chats.zip')).toBeAbsent(),
      receiveChunk(0, 100),
      click(role('button', { name: 'Dismiss' })),
      expect(role('alert')).toBeAbsent(),
    )
  })

  test('dropping only unsupported files queues nothing', () => {
    scene(
      { update, view },
      given(init()),
      dropFiles(dropZone, [archive]),
      expect(role('alert')).toExist(),
      expectAll(uploadRows).toBeEmpty(),
      Command.expectNone(),
    )
  })

  test('the next accepted drop clears an earlier rejection', () => {
    scene(
      { update, view },
      given(init()),
      dropFiles(dropZone, [archive]),
      expect(role('alert')).toExist(),
      dropFiles(dropZone, [contract]),
      expect(role('alert')).toBeAbsent(),
      expectAll(uploadRows).toHaveCount(1),
      receiveChunk(0, 100),
    )
  })

  test('a drop that carries no files explains what to drag instead', () => {
    scene(
      { update, view },
      given(init()),
      dropFiles(dropZone, []),
      expect(text('That was not a file')).toExist(),
      expect(text('Drag photos or PDFs from your computer.')).toExist(),
      expectAll(uploadRows).toBeEmpty(),
    )
  })
})
