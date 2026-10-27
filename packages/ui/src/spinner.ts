import type { Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'
import * as Icon from './icon'

/**
 * Spinner: the shadcn Mira spinner, a rotating `loaderCircle` for work in
 * flight.
 *
 * `view` wraps the icon in `role="status"` with an accessible name (`Loading`
 * by default), because the icon itself is hidden from assistive technology.
 * `className` styles the glyph alone, for a place that draws its own markup:
 *
 *   Spinner.view({ size: 'sm', label: 'Sending' }, h)
 */

export type Size = 'sm' | 'default' | 'lg'

const BASE_CLASS_NAME = 'animate-spin'

const WRAPPER_CLASS_NAME = 'inline-flex shrink-0'

const SIZE_CLASS_NAME: Record<Size, string> = {
  sm: 'size-3',
  default: 'size-4',
  lg: 'size-6',
}

const DEFAULT_LABEL = 'Loading'

export type ClassNameOptions = Readonly<{
  size?: Size | undefined
  className?: string | undefined
}>

export const className = (options: ClassNameOptions = {}): string =>
  cn(
    SIZE_CLASS_NAME[options.size ?? 'default'],
    BASE_CLASS_NAME,
    options.className,
  )

export type ViewConfig = Readonly<{
  size?: Size
  label?: string
  className?: string
}>

export const view = <Message>(
  config: ViewConfig = {},
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [
      h.DataAttribute('slot', 'spinner'),
      h.Role('status'),
      h.AriaLabel(config.label ?? DEFAULT_LABEL),
      h.Class(WRAPPER_CLASS_NAME),
    ],
    [
      Icon.loaderCircle(
        className({ size: config.size, className: config.className }),
      ),
    ],
  )
