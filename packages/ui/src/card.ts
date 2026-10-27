import type { Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Card: the shadcn Mira card surface and its parts.
 *
 * Compose `view` with `header`, `title`, `description`, `action`, `content`
 * and `footer`. The header is a grid that makes room for an action on the
 * right when one is present, which is why each part carries a `data-slot`.
 */

export type Size = 'default' | 'sm'

const ROOT_CLASS_NAME =
  'group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-lg bg-card py-(--card-spacing) text-xs/relaxed text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] *:[img:first-child]:rounded-t-lg *:[img:last-child]:rounded-b-lg'

const HEADER_CLASS_NAME =
  'group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-lg px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)'

const TITLE_CLASS_NAME = 'text-sm font-medium'

const DESCRIPTION_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const ACTION_CLASS_NAME =
  'col-start-2 row-span-2 row-start-1 self-start justify-self-end'

const CONTENT_CLASS_NAME = 'px-(--card-spacing)'

const FOOTER_CLASS_NAME =
  'flex items-center rounded-b-lg px-(--card-spacing) [.border-t]:pt-(--card-spacing)'

export type PartConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
}>

export type ViewConfig = PartConfig &
  Readonly<{
    size?: Size
  }>

export const className = (
  options: Readonly<{ className?: string | undefined }> = {},
): string => cn(ROOT_CLASS_NAME, options.className)

export const view = <Message>(
  config: ViewConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'card'),
      h.DataAttribute('size', config.size ?? 'default'),
      h.Class(className({ className: config.className })),
    ],
    config.children,
  )

export const header = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'card-header'),
      h.Class(cn(HEADER_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const title = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'card-title'),
      h.Class(cn(TITLE_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const description = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [
      h.DataAttribute('slot', 'card-description'),
      h.Class(cn(DESCRIPTION_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const action = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'card-action'),
      h.Class(cn(ACTION_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const content = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'card-content'),
      h.Class(cn(CONTENT_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const footer = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'card-footer'),
      h.Class(cn(FOOTER_CLASS_NAME, config.className)),
    ],
    config.children,
  )
