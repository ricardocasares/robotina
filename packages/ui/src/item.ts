import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'
import * as Separator from './separator'

/**
 * Item: the shadcn Mira list row, a presentational set of parts.
 *
 * `view` is the row itself, a `div` or, with `href`, an `a`. Fill it with
 * `media`, `content` (holding a `title` and a `description`), `actions`, and
 * `header` / `footer` for full-width lines above and below. `group` stacks
 * rows as a list and `separator` rules them off:
 *
 *   Item.view({ variant: 'outline', children: [
 *     Item.media({ variant: 'icon', children: [Icon.info()] }, h),
 *     Item.content({ children: [Item.title({ children: ['Ada'] }, h)] }, h),
 *   ] }, h)
 *
 * `className` carries the row look to another element, which is how the
 * virtual list and the drag-and-drop rows are drawn.
 */

export type Variant = 'default' | 'outline' | 'muted'

export type Size = 'default' | 'sm' | 'xs'

export type MediaVariant = 'default' | 'icon' | 'image'

const ROOT_CLASS_NAME =
  'group/item flex w-full flex-wrap items-center rounded-md border text-xs/relaxed transition-colors duration-100 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50'

const LINK_CLASS_NAME = 'hover:bg-muted'

const VARIANT_CLASS_NAME: Record<Variant, string> = {
  default: 'border-transparent',
  outline: 'border-border',
  muted: 'border-transparent bg-muted/50',
}

const SIZE_CLASS_NAME: Record<Size, string> = {
  default: 'gap-2.5 px-3 py-2.5',
  sm: 'gap-2.5 px-3 py-2.5',
  xs: 'gap-2.5 px-2.5 py-2',
}

const GROUP_CLASS_NAME =
  'group/item-group flex w-full flex-col gap-4 has-data-[size=sm]:gap-2.5 has-data-[size=xs]:gap-2'

const SEPARATOR_CLASS_NAME = 'my-2'

const MEDIA_CLASS_NAME =
  'flex shrink-0 items-center justify-center gap-2 group-has-data-[slot=item-description]/item:translate-y-0.5 group-has-data-[slot=item-description]/item:self-start [&_svg]:pointer-events-none'

const MEDIA_VARIANT_CLASS_NAME: Record<MediaVariant, string> = {
  default: 'bg-transparent',
  icon: "[&_svg:not([class*='size-'])]:size-4",
  image:
    'size-8 overflow-hidden rounded-sm group-data-[size=sm]/item:size-8 group-data-[size=xs]/item:size-6 [&_img]:size-full [&_img]:object-cover',
}

const CONTENT_CLASS_NAME =
  'flex flex-1 flex-col gap-1 group-data-[size=xs]/item:gap-0.5 [&+[data-slot=item-content]]:flex-none'

const TITLE_CLASS_NAME =
  'line-clamp-1 flex w-fit items-center gap-2 text-xs/relaxed leading-snug font-medium underline-offset-4'

const DESCRIPTION_CLASS_NAME =
  'line-clamp-2 text-left text-xs/relaxed font-normal text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary'

const ACTIONS_CLASS_NAME = 'flex items-center gap-2'

const LINE_CLASS_NAME = 'flex basis-full items-center justify-between gap-2'

export type ClassNameOptions = Readonly<{
  variant?: Variant | undefined
  size?: Size | undefined
  isLink?: boolean | undefined
  className?: string | undefined
}>

export const className = (options: ClassNameOptions = {}): string =>
  cn(
    ROOT_CLASS_NAME,
    VARIANT_CLASS_NAME[options.variant ?? 'default'],
    SIZE_CLASS_NAME[options.size ?? 'default'],
    options.isLink === true ? LINK_CLASS_NAME : undefined,
    options.className,
  )

export type ViewConfig<Message> = Readonly<{
  children: ReadonlyArray<Html | string>
  variant?: Variant
  size?: Size
  /** Renders an `a` that takes the hover background. */
  href?: string
  /** Sets `role="listitem"`; use it for rows inside a `group`. */
  isListItem?: boolean
  /** Keys the row when you map a list of them: use a stable id, never the index. */
  key?: string
  className?: string
  /** Spread after the classes, so a handler or id the consumer adds wins. */
  attributes?: ReadonlyArray<Attribute<Message>>
}>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const size = config.size ?? 'default'
  const isLink = config.href !== undefined
  const attributes = [
    ...(config.href === undefined ? [] : [h.Href(config.href)]),
    h.DataAttribute('slot', 'item'),
    h.DataAttribute('variant', config.variant ?? 'default'),
    h.DataAttribute('size', size),
    ...(config.isListItem === true ? [h.Role('listitem')] : []),
    h.Class(
      className({
        variant: config.variant,
        size,
        isLink,
        className: config.className,
      }),
    ),
    ...(config.attributes ?? []),
  ]
  const tag = isLink ? 'a' : 'div'

  return config.key === undefined
    ? h[tag](attributes, config.children)
    : h.keyed(tag)(config.key, attributes, config.children)
}

export type PartConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
}>

export type MediaConfig = PartConfig &
  Readonly<{
    variant?: MediaVariant
  }>

export type GroupConfig = Readonly<{
  children: ReadonlyArray<Html>
  className?: string
}>

export const group = <Message>(
  config: GroupConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'item-group'),
      h.Role('list'),
      h.Class(cn(GROUP_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const separator = <Message>(
  config: Readonly<{ className?: string }>,
  h: HtmlBuilder<Message>,
): Html =>
  Separator.view(
    {
      orientation: 'horizontal',
      className: cn(SEPARATOR_CLASS_NAME, config.className),
    },
    h,
  )

export const media = <Message>(
  config: MediaConfig,
  h: HtmlBuilder<Message>,
): Html => {
  const variant = config.variant ?? 'default'

  return h.div(
    [
      h.DataAttribute('slot', 'item-media'),
      h.DataAttribute('variant', variant),
      h.Class(
        cn(
          MEDIA_CLASS_NAME,
          MEDIA_VARIANT_CLASS_NAME[variant],
          config.className,
        ),
      ),
    ],
    config.children,
  )
}

export const content = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'item-content'),
      h.Class(cn(CONTENT_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const title = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'item-title'),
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
      h.DataAttribute('slot', 'item-description'),
      h.Class(cn(DESCRIPTION_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const actions = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'item-actions'),
      h.Class(cn(ACTIONS_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const header = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'item-header'),
      h.Class(cn(LINE_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const footer = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'item-footer'),
      h.Class(cn(LINE_CLASS_NAME, config.className)),
    ],
    config.children,
  )
