import { Option, Schema } from 'effect'

/**
 * The size in pixels the sender's client recorded for an image, and the box
 * the thread draws it in. Knowing the box before the bytes arrive is what
 * keeps a row from growing when the image loads.
 */

export const MediaSize = Schema.Struct({
  width: Schema.Int,
  height: Schema.Int,
})
export type MediaSize = typeof MediaSize.Type

/** A size from the message's `width` and `height`; `None` when either is missing or zero. */
export const fromDimensions = (
  maybeWidth: number | undefined,
  maybeHeight: number | undefined,
): Option.Option<MediaSize> =>
  maybeWidth !== undefined &&
  maybeHeight !== undefined &&
  maybeWidth > 0 &&
  maybeHeight > 0
    ? Option.some({ width: maybeWidth, height: maybeHeight })
    : Option.none()

export type Bounds = Readonly<{
  maxWidth: number
  maxHeight: number
  minWidth: number
  minHeight: number
}>

/**
 * The size scaled down (never up) to fit within the maximum, keeping its
 * proportions, then widened or heightened to the minimum, so a panorama or
 * a long screenshot still gets a box worth tapping; the image covers it.
 */
export const fit = (size: MediaSize, bounds: Bounds): MediaSize => {
  const scale = Math.min(
    1,
    bounds.maxWidth / size.width,
    bounds.maxHeight / size.height,
  )

  return {
    width: Math.max(bounds.minWidth, Math.round(size.width * scale)),
    height: Math.max(bounds.minHeight, Math.round(size.height * scale)),
  }
}
