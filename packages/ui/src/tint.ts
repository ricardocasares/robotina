import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Tint: one hue an element carries, for colour that belongs to the data (a
 * classifier, a label) rather than to the interface.
 *
 * `attributes` puts the hue on an element; it and everything inside can then
 * use the `tint` tokens: `bg-tint` for a dot or a bar, `bg-tint-soft` behind
 * `text-tint-text` for a chip. `styles.css` fixes their lightness and chroma
 * per theme, so any hue from 0 to 359 reads alike, with enough contrast, in
 * light and in dark. There is no Foldkit component under it.
 *
 *   h.span([...Tint.attributes(212, h), h.Class('text-tint-text')], ['Sales'])
 *   Tint.dot(212, h)
 */

const DOT_CLASS_NAME = 'inline-block size-2 shrink-0 rounded-full bg-tint'

export const attributes = <Message>(
  hue: number,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Attribute<Message>> => [
  h.DataAttribute('tint', ''),
  h.Style({ '--tint-hue': `${hue}` }),
]

export type DotOptions = Readonly<{ className?: string }>

/** A small round swatch of the hue, decorative beside the name it colours. */
export const dot = <Message>(
  hue: number,
  h: HtmlBuilder<Message>,
  options: DotOptions = {},
): Html =>
  h.span([
    ...attributes(hue, h),
    h.DataAttribute('slot', 'tint-dot'),
    h.AriaHidden(true),
    h.Class(cn(DOT_CLASS_NAME, options.className)),
  ])
