import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Badge: the shadcn Mira badge, a small pill for a status or a count.
 *
 * `view` renders a `<span>`. For a link that looks like a badge, put
 * `className({ variant })` on an `<a>`; the `[a]:hover:` rules light up there.
 * `tint` needs a hue on it or on a parent: `attributes: Tint.attributes(hue, h)`.
 */

export type Variant =
  | 'default'
  | 'secondary'
  | 'destructive'
  | 'outline'
  | 'ghost'
  | 'link'
  | 'tint'

const BASE_CLASS_NAME =
  'group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-[0.625rem] font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&>svg]:pointer-events-none [&>svg]:size-2.5!'

const VARIANT_CLASS_NAME: Record<Variant, string> = {
  default: 'bg-primary text-primary-foreground [a]:hover:bg-primary/80',
  secondary: 'bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80',
  destructive:
    'bg-destructive/10 text-destructive focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:focus-visible:ring-destructive/40 [a]:hover:bg-destructive/20',
  outline:
    'border-border bg-input/20 text-foreground dark:bg-input/30 [a]:hover:bg-muted [a]:hover:text-muted-foreground',
  ghost: 'hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50',
  link: 'text-primary underline-offset-4 hover:underline',
  tint: 'bg-tint-soft text-tint-text [a]:hover:bg-tint-soft/80',
}

export type ClassNameOptions = Readonly<{
  variant?: Variant | undefined
  className?: string | undefined
}>

export const className = (options: ClassNameOptions = {}): string =>
  cn(
    BASE_CLASS_NAME,
    VARIANT_CLASS_NAME[options.variant ?? 'default'],
    options.className,
  )

export type ViewConfig<Message> = Readonly<{
  children: ReadonlyArray<Html | string>
  variant?: Variant
  className?: string
  attributes?: ReadonlyArray<Attribute<Message>>
}>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [
      h.DataAttribute('slot', 'badge'),
      h.DataAttribute('variant', config.variant ?? 'default'),
      h.Class(
        className({ variant: config.variant, className: config.className }),
      ),
      ...(config.attributes ?? []),
    ],
    config.children,
  )
