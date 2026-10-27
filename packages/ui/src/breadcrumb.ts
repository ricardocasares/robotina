import type { Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'
import * as Icon from './icon'

/**
 * Breadcrumb: the shadcn Mira breadcrumb trail and its parts.
 *
 * Presentational: Foldkit UI has no counterpart, so there is no state and no
 * hook to style. `view` is the `<nav aria-label="breadcrumb">` landmark; put a
 * `list` in it, `item`s in the list, and in each item either a `link` or the
 * current `page`. A `separator` goes between items and an `ellipsis` stands in
 * for a collapsed run of them:
 *
 *   Breadcrumb.view({ children: [Breadcrumb.list({ children: [
 *     Breadcrumb.item({ children: [Breadcrumb.link({ href: '/chats', children: ['Chats'] }, h)] }, h),
 *     Breadcrumb.separator({}, h),
 *     Breadcrumb.item({ children: [Breadcrumb.page({ children: ['Ana'] }, h)] }, h),
 *   ] }, h)] }, h)
 */

const LIST_CLASS_NAME =
  'flex flex-wrap items-center gap-1.5 text-xs/relaxed wrap-break-word text-muted-foreground'

const ITEM_CLASS_NAME = 'inline-flex items-center gap-1'

const LINK_CLASS_NAME = 'transition-colors hover:text-foreground'

const PAGE_CLASS_NAME = 'font-normal text-foreground'

const SEPARATOR_CLASS_NAME = '[&>svg]:size-3.5'

const ELLIPSIS_CLASS_NAME =
  'flex size-4 items-center justify-center [&>svg]:size-3.5'

export type PartConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
}>

export type LinkConfig = PartConfig & Readonly<{ href: string }>

export type SeparatorConfig = Readonly<{
  children?: ReadonlyArray<Html | string>
  className?: string
}>

export type EllipsisConfig = Readonly<{ className?: string }>

export const view = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.nav(
    [
      h.AriaLabel('breadcrumb'),
      h.DataAttribute('slot', 'breadcrumb'),
      h.Class(cn(config.className)),
    ],
    config.children,
  )

export const list = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.ol(
    [
      h.DataAttribute('slot', 'breadcrumb-list'),
      h.Class(cn(LIST_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const item = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.li(
    [
      h.DataAttribute('slot', 'breadcrumb-item'),
      h.Class(cn(ITEM_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const link = <Message>(
  config: LinkConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.a(
    [
      h.DataAttribute('slot', 'breadcrumb-link'),
      h.Href(config.href),
      h.Class(cn(LINK_CLASS_NAME, config.className)),
    ],
    config.children,
  )

/** The current page: not a link, and announced as the current location. */
export const page = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [
      h.DataAttribute('slot', 'breadcrumb-page'),
      h.Role('link'),
      h.AriaDisabled(true),
      h.AriaCurrent('page'),
      h.Class(cn(PAGE_CLASS_NAME, config.className)),
    ],
    config.children,
  )

/** A chevron between two items unless `children` replaces it. */
export const separator = <Message>(
  config: SeparatorConfig = {},
  h: HtmlBuilder<Message>,
): Html =>
  h.li(
    [
      h.DataAttribute('slot', 'breadcrumb-separator'),
      h.Role('presentation'),
      h.AriaHidden(true),
      h.Class(cn(SEPARATOR_CLASS_NAME, config.className)),
    ],
    config.children ?? [Icon.chevronRight('')],
  )

/** Stands in for the items a trail leaves out. */
export const ellipsis = <Message>(
  config: EllipsisConfig = {},
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [
      h.DataAttribute('slot', 'breadcrumb-ellipsis'),
      h.Role('presentation'),
      h.AriaHidden(true),
      h.Class(cn(ELLIPSIS_CLASS_NAME, config.className)),
    ],
    [Icon.ellipsis(''), h.span([h.Class('sr-only')], ['More'])],
  )
