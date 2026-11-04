import type { Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Empty: the shadcn Mira empty state and its parts.
 *
 * Compose `view` with `header`, `media`, `title`, `description` and
 * `content`: the header stacks the media, title and description, and the
 * content holds the actions that get the reader out of the empty state. The
 * root draws no border of its own; add `border` through `className` for the
 * dashed outline.
 *
 * Every button or link-button in the content takes `size: Empty.ACTION_SIZE`,
 * so the actions of any two empty states are the same height.
 *
 *   Empty.view({ children: [Empty.header({ children: [...] }, h)] }, h)
 */

export type MediaVariant = 'default' | 'icon'

/** The `Button` size of an action in `content`. */
export const ACTION_SIZE = 'sm' as const

const ROOT_CLASS_NAME =
  'flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-xl border-dashed p-6 text-center text-balance'

const HEADER_CLASS_NAME = 'flex max-w-sm flex-col items-center gap-1'

const MEDIA_BASE_CLASS_NAME =
  'mb-2 flex shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg]:shrink-0'

const MEDIA_VARIANT_CLASS_NAME: Record<MediaVariant, string> = {
  default: 'bg-transparent',
  icon: "flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground [&_svg:not([class*='size-'])]:size-4",
}

const TITLE_CLASS_NAME = 'text-sm font-medium tracking-tight'

const DESCRIPTION_CLASS_NAME =
  'text-xs/relaxed text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary'

const CONTENT_CLASS_NAME =
  'flex w-full max-w-sm min-w-0 flex-col items-center gap-2 text-xs/relaxed text-balance'

export type PartConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
}>

export type MediaConfig = PartConfig &
  Readonly<{
    variant?: MediaVariant
  }>

export const className = (
  options: Readonly<{ className?: string | undefined }> = {},
): string => cn(ROOT_CLASS_NAME, options.className)

export const view = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'empty'),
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
      h.DataAttribute('slot', 'empty-header'),
      h.Class(cn(HEADER_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const media = <Message>(
  config: MediaConfig,
  h: HtmlBuilder<Message>,
): Html => {
  const variant = config.variant ?? 'default'

  return h.div(
    [
      h.DataAttribute('slot', 'empty-icon'),
      h.DataAttribute('variant', variant),
      h.Class(
        cn(
          MEDIA_BASE_CLASS_NAME,
          MEDIA_VARIANT_CLASS_NAME[variant],
          config.className,
        ),
      ),
    ],
    config.children,
  )
}

export const title = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'empty-title'),
      h.Class(cn(TITLE_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const description = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'empty-description'),
      h.Class(cn(DESCRIPTION_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const content = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'empty-content'),
      h.Class(cn(CONTENT_CLASS_NAME, config.className)),
    ],
    config.children,
  )
