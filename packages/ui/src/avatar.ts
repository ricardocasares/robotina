import { Option } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Avatar: the shadcn Mira avatar, a round picture with a text fallback.
 *
 * `view` shows the image when `maybeSrc` is some, else the fallback (initials
 * or an icon). `group` overlaps several avatars with a ring between them and
 * takes an optional overflow count.
 */

export type Size = 'default' | 'sm' | 'lg'

const ROOT_CLASS_NAME =
  'group/avatar relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-darken data-[size=lg]:size-10 data-[size=sm]:size-6 dark:after:mix-blend-lighten'

const IMAGE_CLASS_NAME = 'aspect-square size-full rounded-full object-cover'

const FALLBACK_CLASS_NAME =
  'flex size-full items-center justify-center rounded-full bg-muted text-sm text-muted-foreground group-data-[size=sm]/avatar:text-xs'

const GROUP_CLASS_NAME =
  'group/avatar-group flex -space-x-2 *:data-[slot=avatar]:ring-2 *:data-[slot=avatar]:ring-background'

const GROUP_COUNT_CLASS_NAME =
  'relative flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs/relaxed text-muted-foreground ring-2 ring-background group-has-data-[size=lg]/avatar-group:size-10 group-has-data-[size=sm]/avatar-group:size-6 [&>svg]:size-4 group-has-data-[size=lg]/avatar-group:[&>svg]:size-5 group-has-data-[size=sm]/avatar-group:[&>svg]:size-3'

export type ViewConfig = Readonly<{
  /** Alternative text for the image, and the accessible name of the fallback. */
  alt: string
  maybeSrc: Option.Option<string>
  fallback: ReadonlyArray<Html | string>
  size?: Size
  className?: string
}>

export const view = <Message>(
  config: ViewConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [
      h.DataAttribute('slot', 'avatar'),
      h.DataAttribute('size', config.size ?? 'default'),
      h.Class(cn(ROOT_CLASS_NAME, config.className)),
    ],
    [
      Option.match(config.maybeSrc, {
        onNone: () =>
          h.span(
            [
              h.DataAttribute('slot', 'avatar-fallback'),
              h.Role('img'),
              h.AriaLabel(config.alt),
              h.Class(FALLBACK_CLASS_NAME),
            ],
            config.fallback,
          ),
        onSome: src =>
          h.img([
            h.DataAttribute('slot', 'avatar-image'),
            h.Src(src),
            h.Alt(config.alt),
            h.Class(IMAGE_CLASS_NAME),
          ]),
      }),
    ],
  )

export type GroupConfig = Readonly<{
  children: ReadonlyArray<Html>
  /** Shown as a trailing "+N" circle when some. */
  maybeOverflowCount: Option.Option<number>
  className?: string
}>

export const group = <Message>(
  config: GroupConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'avatar-group'),
      h.Class(cn(GROUP_CLASS_NAME, config.className)),
    ],
    [
      ...config.children,
      Option.match(config.maybeOverflowCount, {
        onNone: () => h.empty,
        onSome: count =>
          h.span(
            [
              h.DataAttribute('slot', 'avatar-group-count'),
              h.Class(GROUP_COUNT_CLASS_NAME),
            ],
            [`+${count}`],
          ),
      }),
    ],
  )
