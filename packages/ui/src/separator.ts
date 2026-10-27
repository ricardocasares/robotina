import type { Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Separator: a hairline between sections, horizontal by default.
 *
 * Decorative by default (`role="none"`); set `isDecorative: false` for a
 * separator that assistive technology should announce.
 */

export type Orientation = 'horizontal' | 'vertical'

const CLASS_NAME =
  'shrink-0 bg-border data-horizontal:h-px data-horizontal:w-full data-vertical:w-px data-vertical:self-stretch'

export type ViewConfig = Readonly<{
  orientation?: Orientation
  isDecorative?: boolean
  className?: string
}>

export const view = <Message>(
  config: ViewConfig = {},
  h: HtmlBuilder<Message>,
): Html => {
  const orientation = config.orientation ?? 'horizontal'
  const isDecorative = config.isDecorative ?? true

  return h.div([
    h.DataAttribute('slot', 'separator'),
    h.DataAttribute('orientation', orientation),
    h.DataAttribute(orientation, ''),
    h.Role(isDecorative ? 'none' : 'separator'),
    ...(isDecorative ? [] : [h.AriaOrientation(orientation)]),
    h.Class(cn(CLASS_NAME, config.className)),
  ])
}
