import type { Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Kbd: the shadcn Mira keyboard key, a small chip for a shortcut hint.
 *
 * `view` renders a `<kbd>`; `group` renders the `<kbd>` that holds several of
 * them for a chord (`⌘` then `K`). Both carry a `data-slot` because other
 * components restyle them from outside: an Input Group addon shrinks the
 * chip, and a tooltip inverts its colours (`in-data-[slot=tooltip-content]`).
 * Put text or an icon in `children`; icons are sized to `size-3`.
 *
 *   Kbd.view({ children: ['⌘K'] }, h)
 */

const KBD_CLASS_NAME =
  "pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-xs bg-muted px-1 font-sans text-[0.625rem] font-medium text-muted-foreground select-none in-data-[slot=tooltip-content]:bg-background/20 in-data-[slot=tooltip-content]:text-background dark:in-data-[slot=tooltip-content]:bg-background/10 [&_svg:not([class*='size-'])]:size-3"

const GROUP_CLASS_NAME = 'inline-flex items-center gap-1'

export type ClassNameOptions = Readonly<{
  className?: string | undefined
}>

export const className = (options: ClassNameOptions = {}): string =>
  cn(KBD_CLASS_NAME, options.className)

export type ViewConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
}>

export const view = <Message>(
  config: ViewConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.kbd(
    [
      h.DataAttribute('slot', 'kbd'),
      h.Class(className({ className: config.className })),
    ],
    config.children,
  )

export const group = <Message>(
  config: ViewConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.kbd(
    [
      h.DataAttribute('slot', 'kbd-group'),
      h.Class(cn(GROUP_CLASS_NAME, config.className)),
    ],
    config.children,
  )
