import type { Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Skeleton: the shadcn Mira skeleton, a pulsing placeholder for content that
 * has not arrived.
 *
 * It has no size of its own: `className` gives it the shape of what it stands
 * in for (`h-4 w-32`, `size-10 rounded-full`). The block is decorative and
 * hidden from assistive technology; mark the region it sits in with
 * `aria-busy` while the real content loads.
 *
 *   Skeleton.view({ className: 'h-4 w-32' }, h)
 */

const BASE_CLASS_NAME = 'animate-pulse rounded-md bg-muted'

export type ClassNameOptions = Readonly<{ className?: string | undefined }>

export const className = (options: ClassNameOptions = {}): string =>
  cn(BASE_CLASS_NAME, options.className)

export type ViewConfig = Readonly<{ className?: string }>

export const view = <Message>(
  config: ViewConfig = {},
  h: HtmlBuilder<Message>,
): Html =>
  h.div([
    h.DataAttribute('slot', 'skeleton'),
    h.AriaHidden(true),
    h.Class(className({ className: config.className })),
  ])
