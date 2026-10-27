import { Array, Predicate } from 'effect'
import { Submodel } from 'foldkit'
import type { Html } from 'foldkit/html'

import { Slider as FoldkitSlider } from '@foldkit/ui'

import { cn } from './cn'

/**
 * Slider: the shadcn Mira slider over Foldkit's `Slider` Submodel.
 *
 * The Model, Messages, `init`, `update`, `subscriptions` and the value helpers
 * are Foldkit's own; this module replaces the view. The parent owns the value:
 * pass it as `value` and fold the `ChangedValue` OutMessage back into the
 * Model. Mount `subscriptions` too, or a pointer drag never ends. The view
 * draws the muted track, the primary range and the round thumb, and styles
 * `data-horizontal`, `data-vertical`, `data-dragging` and `data-disabled`.
 *
 * The thumb uses Foldkit's `thumbAlignment: 'Edge'` with `thumbSize` equal to
 * the thumb's `size-3`, so at the minimum and maximum the thumb sits inside the
 * track instead of overflowing it by half its width, and the range ends under
 * the thumb's centre. Keep `THUMB_SIZE` equal to the thumb's size class: the
 * inset positions the thumb and the range, while the pointer mapping measures
 * the rendered thumb.
 *
 * Name the slider with the `label` slot, `ariaLabel` or `ariaLabelledBy`; the
 * thumb references the rendered label when neither attribute is given.
 */

export {
  Model,
  Message,
  OutMessage,
  Orientation,
  ThumbAlignment,
  init,
  update,
  reflectRange,
  subscriptions,
  subscriptionsForRoot,
  fractionOfValue,
  snapAndClamp,
  valueFromPointer,
  type InitConfig,
  type PressedThumb,
  type PressedPointer,
  type MovedDragPointer,
  type ReleasedDragPointer,
  type CancelledDrag,
  type PressedKeyboardNavigation,
} from '@foldkit/ui/slider'

const THUMB_SIZE = '0.75rem'

const WRAPPER_CLASS_NAME: Record<FoldkitSlider.Orientation, string> = {
  Horizontal: 'grid w-full gap-2',
  Vertical: 'grid h-full w-fit justify-items-center gap-2',
}

const HEADER_CLASS_NAME = 'flex w-full items-center justify-between gap-2'

const LABEL_CLASS_NAME =
  'flex items-center gap-2 text-xs/relaxed leading-none font-medium select-none'

const VALUE_CLASS_NAME =
  'text-xs/relaxed leading-none text-muted-foreground tabular-nums'

const ROOT_CLASS_NAME =
  'relative flex w-full touch-none items-center select-none data-disabled:opacity-50 data-vertical:h-full data-vertical:min-h-40 data-vertical:w-auto data-vertical:flex-col'

const TRACK_CLASS_NAME =
  'relative grow overflow-hidden rounded-md bg-muted data-horizontal:h-1 data-horizontal:w-full data-vertical:h-full data-vertical:w-1'

const RANGE_CLASS_NAME = 'absolute bg-primary select-none'

const THUMB_CLASS_NAME =
  'relative block size-3 shrink-0 rounded-md border border-ring bg-white ring-ring/30 transition-[color,box-shadow] select-none after:absolute after:-inset-2 hover:ring-2 focus-visible:ring-2 focus-visible:outline-hidden active:ring-2 data-dragging:ring-2 data-disabled:pointer-events-none'

export type ViewInputs = Omit<
  FoldkitSlider.ViewInputs,
  'toView' | 'thumbAlignment' | 'thumbSize'
> &
  Readonly<{
    label?: ReadonlyArray<Html | string>
    valueLabel?: ReadonlyArray<Html | string>
    className?: string
  }>

export const view = Submodel.defineView<
  FoldkitSlider.Model,
  FoldkitSlider.Message,
  ViewInputs
>((model, inputs, h) => {
  const { label, valueLabel, className, ...foldkitInputs } = inputs

  const orientation = foldkitInputs.orientation ?? 'Horizontal'
  const isDisabled = foldkitInputs.isDisabled === true

  return FoldkitSlider.view(
    model,
    {
      ...foldkitInputs,
      thumbAlignment: 'Edge',
      thumbSize: THUMB_SIZE,
      toView: attributes =>
        h.div(
          [h.Class(cn(WRAPPER_CLASS_NAME[orientation], className))],
          [
            Predicate.isUndefined(label) && Predicate.isUndefined(valueLabel)
              ? h.empty
              : h.div(
                  [h.Class(cn(HEADER_CLASS_NAME, isDisabled && 'opacity-50'))],
                  [
                    Predicate.isUndefined(label)
                      ? h.empty
                      : h.label(
                          [...attributes.label, h.Class(LABEL_CLASS_NAME)],
                          label,
                        ),
                    Predicate.isUndefined(valueLabel)
                      ? h.empty
                      : h.span([h.Class(VALUE_CLASS_NAME)], valueLabel),
                  ],
                ),
            h.div(
              [...attributes.root, h.Class(ROOT_CLASS_NAME)],
              [
                h.div(
                  [...attributes.track, h.Class(TRACK_CLASS_NAME)],
                  [
                    h.div([
                      ...attributes.filledTrack,
                      h.Class(RANGE_CLASS_NAME),
                    ]),
                  ],
                ),
                h.div([...attributes.thumb, h.Class(THUMB_CLASS_NAME)]),
              ],
            ),
            Array.isReadonlyArrayNonEmpty(attributes.hiddenInput)
              ? h.input([...attributes.hiddenInput])
              : h.empty,
          ],
        ),
    },
    h,
  )
})
