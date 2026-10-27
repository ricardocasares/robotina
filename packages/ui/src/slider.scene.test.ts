import {
  expect,
  expectOutMessage,
  given,
  keydown,
  role,
  scene,
  selector,
  withViewInputs,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import * as Slider from './slider'

const SLIDER_ID = 'autonomy'

const sceneView = withViewInputs(Slider.view, { value: 5 })

const idleModel = Slider.init({ id: SLIDER_ID, min: 0, max: 10, step: 1 })

const draggingModel = Slider.update(
  idleModel,
  Slider.Message.PressedThumb({ originValue: 5 }),
).model

const root = selector(`[data-slider-id="${SLIDER_ID}"]`)
const track = selector(`[data-slider-track-id="${SLIDER_ID}"]`)
const range = selector(`[data-slider-track-id="${SLIDER_ID}"] div`)
const thumb = role('slider')
const header = selector('div.justify-between')
const hiddenInput = selector('input[type="hidden"]')

describe('Slider', () => {
  test('renders the muted track, the primary range and the round thumb', () => {
    scene(
      { update: Slider.update, view: sceneView() },
      given(idleModel),
      expect(root).toHaveClass('relative'),
      expect(root).toHaveClass('touch-none'),
      expect(root).toHaveAttr('data-horizontal', ''),
      expect(track).toHaveClass('bg-muted'),
      expect(track).toHaveClass('rounded-md'),
      expect(track).toHaveClass('data-horizontal:h-1'),
      expect(track).toHaveAttr('data-horizontal', ''),
      expect(range).toHaveClass('bg-primary'),
      expect(thumb).toHaveClass('size-3'),
      expect(thumb).toHaveClass('bg-white'),
      expect(thumb).toHaveClass('border-ring'),
      expect(thumb).toHaveAttr('aria-valuenow', '5'),
      expect(header).not.toExist(),
      expect(hiddenInput).not.toExist(),
    )
  })

  test('the thumb travels inside the track and the range ends under it', () => {
    scene(
      { update: Slider.update, view: sceneView({ value: 10 }) },
      given(idleModel),
      expect(track).toHaveAttr('data-thumb-alignment', 'edge'),
      expect(thumb).toHaveStyle('left', 'calc((100% - 0.75rem) * 1)'),
      expect(range).toHaveStyle(
        'width',
        'calc((100% - 0.75rem) * 1 + 0.75rem / 2)',
      ),
    )
  })

  test('a vertical slider swaps the axis hooks and positions from the bottom', () => {
    scene(
      { update: Slider.update, view: sceneView({ orientation: 'Vertical' }) },
      given(idleModel),
      expect(root).toHaveAttr('data-vertical', ''),
      expect(root).toHaveClass('data-vertical:min-h-40'),
      expect(track).toHaveAttr('data-vertical', ''),
      expect(track).toHaveClass('data-vertical:w-1'),
      expect(thumb).toHaveAttr('aria-orientation', 'vertical'),
      expect(thumb).toHaveStyle('bottom', 'calc((100% - 0.75rem) * 0.5)'),
    )
  })

  test('the label slot names the thumb and the value label sits opposite it', () => {
    scene(
      {
        update: Slider.update,
        view: sceneView({ label: ['Autonomy'], valueLabel: ['Level 5'] }),
      },
      given(idleModel),
      expect(selector(`#${SLIDER_ID}-label`)).toHaveText('Autonomy'),
      expect(thumb).toHaveAttr('aria-labelledby', `${SLIDER_ID}-label`),
      expect(header).toExist(),
      expect(selector('span.tabular-nums')).toHaveText('Level 5'),
    )
  })

  test('an aria label names the thumb without rendering a label', () => {
    scene(
      { update: Slider.update, view: sceneView({ ariaLabel: 'Volume' }) },
      given(idleModel),
      expect(thumb).toHaveAttr('aria-label', 'Volume'),
      expect(header).not.toExist(),
    )
  })

  test('a dragging slider carries the hook and keeps the ring on the thumb', () => {
    scene(
      { update: Slider.update, view: sceneView() },
      given(draggingModel),
      expect(root).toHaveAttr('data-dragging', ''),
      expect(thumb).toHaveAttr('data-dragging', ''),
      expect(thumb).toHaveClass('data-dragging:ring-2'),
    )
  })

  test('a disabled slider carries the hook, is disabled and fades', () => {
    scene(
      {
        update: Slider.update,
        view: sceneView({ isDisabled: true, label: ['Autonomy'] }),
      },
      given(idleModel),
      expect(root).toHaveAttr('data-disabled', ''),
      expect(root).toHaveClass('data-disabled:opacity-50'),
      expect(thumb).toHaveAttr('data-disabled', ''),
      expect(thumb).toBeDisabled(),
      expect(thumb).toHaveClass('data-disabled:pointer-events-none'),
      expect(thumb).not.toHaveHandler('keydown'),
      expect(header).toHaveClass('opacity-50'),
    )
  })

  test('a read-only slider carries the hook and drops the handlers', () => {
    scene(
      { update: Slider.update, view: sceneView({ isReadOnly: true }) },
      given(idleModel),
      expect(root).toHaveAttr('data-readonly', ''),
      expect(thumb).toHaveAttr('aria-readonly', 'true'),
      expect(thumb).toHaveAttr('tabIndex', '0'),
      expect(track).not.toHaveHandler('pointerdown'),
      expect(thumb).not.toHaveHandler('keydown'),
    )
  })

  test('the arrow keys ask the parent for the next value', () => {
    scene(
      { update: Slider.update, view: sceneView() },
      given(idleModel),
      keydown(thumb, 'ArrowRight'),
      expectOutMessage(Slider.OutMessage.ChangedValue({ value: 6 })),
    )
  })

  test('a named slider renders the hidden input', () => {
    scene(
      { update: Slider.update, view: sceneView({ name: 'autonomy' }) },
      given(idleModel),
      expect(hiddenInput).toHaveAttr('name', 'autonomy'),
      expect(hiddenInput).toHaveAttr('value', '5'),
    )
  })

  test("the consumer's className reaches the wrapper", () => {
    scene(
      { update: Slider.update, view: sceneView({ className: 'max-w-xs' }) },
      given(idleModel),
      expect(selector('div.max-w-xs')).toExist(),
    )
  })
})
