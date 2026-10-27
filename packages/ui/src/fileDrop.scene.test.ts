import type { HtmlBuilder } from 'foldkit/html'
import {
  changeFiles,
  dropFiles,
  expect,
  expectOutMessage,
  given,
  scene,
  selector,
  text,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import * as FileDrop from './fileDrop'

type Options = Partial<FileDrop.ViewInputs>

const view =
  (options: Options = {}) =>
  (model: FileDrop.Model, h: HtmlBuilder<FileDrop.Message>) =>
    FileDrop.view(
      model,
      { title: 'Drop photos here', hint: 'PNG or JPG up to 16 MB', ...options },
      h,
    )

const initial = FileDrop.init({ id: 'chat-media' })
const dragOver = FileDrop.update(
  initial,
  FileDrop.Message.EnteredDragZone(),
).model

const zone = selector('[data-slot="file-drop"]')
const fileInput = selector('input[type="file"]')

const photo = new globalThis.File(['pixels'], 'sunset.png', {
  type: 'image/png',
})

describe('FileDrop', () => {
  test('renders the dashed Mira zone around a hidden file input', () => {
    scene(
      { update: FileDrop.update, view: view() },
      given(initial),
      expect(selector('label')).toExist(),
      expect(zone).toHaveClass('border-dashed'),
      expect(zone).toHaveClass('border-border'),
      expect(zone).toHaveClass('bg-input/20'),
      expect(zone).toHaveClass('min-h-32'),
      expect(zone).toHaveClass('rounded-lg'),
      expect(zone).toHaveClass('p-6'),
      expect(zone).toHaveClass('text-center'),
      expect(fileInput).toHaveAttr('id', 'chat-media'),
      expect(fileInput).toHaveClass('sr-only'),
    )
  })

  test('shows the upload icon, the title and the hint', () => {
    scene(
      { update: FileDrop.update, view: view() },
      given(initial),
      expect(selector('svg')).toExist(),
      expect(text('Drop photos here')).toExist(),
      expect(text('PNG or JPG up to 16 MB')).toExist(),
    )
  })

  test('without a hint there is no hint line', () => {
    scene(
      {
        update: FileDrop.update,
        view: (model: FileDrop.Model, h: HtmlBuilder<FileDrop.Message>) =>
          FileDrop.view(model, { title: 'Drop photos here' }, h),
      },
      given(initial),
      expect(selector('p')).toBeAbsent(),
    )
  })

  test("forwards Foldkit's inputs to the hidden input", () => {
    scene(
      {
        update: FileDrop.update,
        view: view({ multiple: true, accept: ['image/png', '.jpg'] }),
      },
      given(initial),
      expect(fileInput).toHaveAttr('multiple'),
      expect(fileInput).toHaveAttr('accept', 'image/png,.jpg'),
    )
  })

  test('the zone styles the drag-over and disabled hooks', () => {
    scene(
      { update: FileDrop.update, view: view() },
      given(initial),
      expect(zone).toHaveClass('data-drag-over:border-ring'),
      expect(zone).toHaveClass('data-drag-over:bg-accent'),
      expect(zone).toHaveClass('data-disabled:opacity-50'),
      expect(zone).not.toHaveAttr('data-drag-over'),
      expect(zone).not.toHaveAttr('data-disabled'),
    )
  })

  test('a drag over the zone sets data-drag-over', () => {
    scene(
      { update: FileDrop.update, view: view() },
      given(dragOver),
      expect(zone).toHaveAttr('data-drag-over'),
    )
  })

  test('a disabled zone carries the hook and disables the input', () => {
    scene(
      { update: FileDrop.update, view: view({ isDisabled: true }) },
      given(initial),
      expect(zone).toHaveAttr('data-disabled'),
      expect(fileInput).toBeDisabled(),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update: FileDrop.update, view: view({ className: 'min-h-48' }) },
      given(initial),
      expect(zone).toHaveClass('min-h-48'),
      expect(zone).not.toHaveClass('min-h-32'),
    )
  })

  test('picking files reports them as an OutMessage', () => {
    scene(
      { update: FileDrop.update, view: view() },
      given(initial),
      changeFiles(fileInput, [photo]),
      expectOutMessage(FileDrop.OutMessage.ReceivedFiles({ files: [photo] })),
    )
  })

  test('dropping files on the zone reports them as an OutMessage', () => {
    scene(
      { update: FileDrop.update, view: view() },
      given(dragOver),
      dropFiles(zone, [photo]),
      expectOutMessage(FileDrop.OutMessage.ReceivedFiles({ files: [photo] })),
      expect(zone).not.toHaveAttr('data-drag-over'),
    )
  })
})
