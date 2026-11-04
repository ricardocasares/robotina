import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'

import { Button as FoldkitButton } from '@foldkit/ui'

import { cn } from './cn'

/**
 * Button: the shadcn Mira button over Foldkit's `Button` helper.
 *
 * `view` renders a `<button>` with Foldkit's attribute bundle (type, tabindex,
 * `aria-disabled`, `data-disabled`, the click handler) and the Mira classes for
 * a variant and size. `className` alone styles something that is not a button
 * element, such as a link that should look like one:
 *
 *   h.a([h.Href(href), h.Class(Button.className({ variant: 'outline' }))], ['Docs'])
 *
 * Foldkit sets `data-disabled` (never the native `disabled`) and the floating
 * components set `data-open` on their trigger, so those are the state hooks the
 * classes target.
 *
 * `tint` needs a hue on the button or on a parent: `attributes: Tint.attributes(hue, h)`.
 */

export type Variant =
  | 'default'
  | 'outline'
  | 'secondary'
  | 'ghost'
  | 'destructive'
  | 'link'
  | 'tint'

export type Size =
  | 'default'
  | 'xs'
  | 'sm'
  | 'lg'
  | 'icon'
  | 'icon-xs'
  | 'icon-sm'
  | 'icon-lg'

const BASE_CLASS_NAME =
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-xs/relaxed font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 active:not-aria-[haspopup]:translate-y-px data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

const VARIANT_CLASS_NAME: Record<Variant, string> = {
  default: 'bg-primary text-primary-foreground hover:bg-primary/80',
  outline:
    'border-border hover:bg-input/50 hover:text-foreground data-open:bg-muted data-open:text-foreground dark:bg-input/30',
  secondary:
    'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] data-open:bg-secondary data-open:text-secondary-foreground',
  ghost:
    'hover:bg-muted hover:text-foreground data-open:bg-muted data-open:text-foreground dark:hover:bg-muted/50',
  destructive:
    'bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40',
  link: 'text-primary underline-offset-4 hover:underline',
  tint: 'bg-tint-soft text-tint-text hover:bg-tint-soft/80 data-open:bg-tint-soft data-open:text-tint-text',
}

const SIZE_CLASS_NAME: Record<Size, string> = {
  default:
    "h-7 gap-1 px-2 text-xs/relaxed has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
  xs: "h-5 gap-1 rounded-sm px-2 text-[0.625rem] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-2.5",
  sm: "h-6 gap-1 px-2 text-xs/relaxed has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
  lg: "h-8 gap-1 px-2.5 text-xs/relaxed has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-4",
  icon: "size-7 [&_svg:not([class*='size-'])]:size-3.5",
  'icon-xs': "size-5 rounded-sm [&_svg:not([class*='size-'])]:size-2.5",
  'icon-sm': "size-6 [&_svg:not([class*='size-'])]:size-3",
  'icon-lg': "size-8 [&_svg:not([class*='size-'])]:size-4",
}

export type ClassNameOptions = Readonly<{
  variant?: Variant | undefined
  size?: Size | undefined
  className?: string | undefined
}>

export const className = (options: ClassNameOptions = {}): string =>
  cn(
    BASE_CLASS_NAME,
    VARIANT_CLASS_NAME[options.variant ?? 'default'],
    SIZE_CLASS_NAME[options.size ?? 'default'],
    options.className,
  )

export type ViewConfig<Message> = Omit<
  FoldkitButton.ViewConfig<Message>,
  'toView'
> &
  Readonly<{
    children: ReadonlyArray<Html | string>
    variant?: Variant
    size?: Size
    className?: string
    /** Spread after the bundle and the classes, so a later attribute wins. */
    attributes?: ReadonlyArray<Attribute<Message>>
  }>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    children,
    variant,
    size,
    className: extraClassName,
    attributes = [],
    ...foldkitConfig
  } = config

  return FoldkitButton.view(
    {
      ...foldkitConfig,
      toView: ({ button }) =>
        h.button(
          [
            ...button,
            h.Class(className({ variant, size, className: extraClassName })),
            ...attributes,
          ],
          children,
        ),
    },
    h,
  )
}
