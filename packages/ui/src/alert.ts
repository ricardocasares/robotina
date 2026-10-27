import { Predicate } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Alert: the shadcn Mira alert, a callout for something the reader should
 * notice without leaving the page.
 *
 * `view` lays out an optional icon, a title, a description and an optional
 * action. The icon must be a direct child of the grid, which is how every
 * `Icon` helper renders, so pass it unwrapped (`Icon.info('')`). The root has
 * `role="alert"`; use `role: 'status'` for a callout that should not interrupt
 * a screen reader.
 *
 *   Alert.view({ icon: Icon.info(''), title: ['Heads up'], description: ['...'] }, h)
 */

export type Variant = 'default' | 'destructive'

export type Role = 'alert' | 'status'

const BASE_CLASS_NAME =
  "group/alert relative grid w-full gap-0.5 rounded-lg border px-2 py-1.5 text-left text-xs/relaxed has-data-[slot=alert-action]:relative has-data-[slot=alert-action]:pr-18 has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-1.5 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg]:text-current *:[svg:not([class*='size-'])]:size-3.5"

const VARIANT_CLASS_NAME: Record<Variant, string> = {
  default: 'bg-card text-card-foreground',
  destructive:
    'bg-card text-destructive *:data-[slot=alert-description]:text-destructive/90 *:[svg]:text-current',
}

const TITLE_CLASS_NAME =
  'font-medium group-has-[>svg]/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground'

const DESCRIPTION_CLASS_NAME =
  'text-xs/relaxed text-balance text-muted-foreground md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4'

const ACTION_CLASS_NAME = 'absolute top-1.5 right-2'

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

export type ViewConfig = Readonly<{
  icon?: Html
  title?: ReadonlyArray<Html | string>
  description?: ReadonlyArray<Html | string>
  action?: Html
  variant?: Variant
  role?: Role
  className?: string
}>

export const view = <Message>(
  config: ViewConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'alert'),
      h.DataAttribute('variant', config.variant ?? 'default'),
      h.Role(config.role ?? 'alert'),
      h.Class(
        className({ variant: config.variant, className: config.className }),
      ),
    ],
    [
      config.icon ?? h.empty,
      Predicate.isUndefined(config.title)
        ? h.empty
        : h.div(
            [h.DataAttribute('slot', 'alert-title'), h.Class(TITLE_CLASS_NAME)],
            config.title,
          ),
      Predicate.isUndefined(config.description)
        ? h.empty
        : h.div(
            [
              h.DataAttribute('slot', 'alert-description'),
              h.Class(DESCRIPTION_CLASS_NAME),
            ],
            config.description,
          ),
      Predicate.isUndefined(config.action)
        ? h.empty
        : h.div(
            [
              h.DataAttribute('slot', 'alert-action'),
              h.Class(ACTION_CLASS_NAME),
            ],
            [config.action],
          ),
    ],
  )
