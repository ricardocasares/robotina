import { Array, Predicate, pipe } from 'effect'
import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'

import { Nav as FoldkitNav } from '@foldkit/ui'

import { cn } from './cn'

/**
 * Nav: the shadcn Mira navigation links over Foldkit's stateless `Nav`
 * helper.
 *
 * Renders a `<nav>` landmark holding a list of links. The current item is
 * derived from the URL by `isItemCurrent`, and Foldkit marks its link with
 * `aria-current="page"` and `data-current`, which the item classes style.
 * `horizontal` is the navigation-menu bar, `vertical` the sidebar menu:
 *
 *   Nav.view({ items, ariaLabel: 'Settings', toHref, isItemCurrent, itemToContent: item => [item] }, h)
 */

export type Orientation = 'horizontal' | 'vertical'

export type ItemContext = Readonly<{ isCurrent: boolean; index: number }>

const NAV_CLASS_NAME: Record<Orientation, string> = {
  horizontal: 'relative flex max-w-max flex-1 items-center justify-center',
  vertical: 'w-full',
}

const LIST_CLASS_NAME: Record<Orientation, string> = {
  horizontal: 'flex flex-1 list-none items-center justify-center gap-0',
  vertical: 'flex w-full min-w-0 flex-col gap-px',
}

const ITEM_CLASS_NAME: Record<Orientation, string> = {
  horizontal: 'relative',
  vertical: 'relative w-full',
}

const LINK_CLASS_NAME: Record<Orientation, string> = {
  horizontal:
    "inline-flex h-9 w-max items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs/relaxed font-medium transition-all outline-none hover:bg-muted focus:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-1 data-current:bg-muted/50 data-current:hover:bg-muted data-current:focus:bg-muted [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  vertical:
    'flex h-8 w-full items-center gap-2 overflow-hidden rounded-[calc(var(--radius-sm)+2px)] p-2 text-left text-xs ring-sidebar-ring outline-hidden transition-[width,height,padding] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground data-current:bg-sidebar-accent data-current:font-medium data-current:text-sidebar-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&>span:last-child]:truncate',
}

export type ViewInputs<Message, Value extends string = string> = Omit<
  FoldkitNav.ViewInputs<Value>,
  'toView'
> &
  Readonly<{
    itemToContent: (
      value: Value,
      context: ItemContext,
    ) => ReadonlyArray<Html | string>
    itemToIcon?: (value: Value, context: ItemContext) => Html
    /** Spread after the link's bundle and classes, so a later attribute wins. */
    itemToAttributes?: (
      value: Value,
      context: ItemContext,
    ) => ReadonlyArray<Attribute<Message>>
    orientation?: Orientation
    itemClassName?: string
    className?: string
  }>

export const view = <Message, Value extends string = string>(
  inputs: ViewInputs<Message, Value>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    itemToContent,
    itemToIcon,
    itemToAttributes,
    orientation = 'horizontal',
    itemClassName,
    className,
    ...foldkitInputs
  } = inputs

  return FoldkitNav.view<Value>({
    ...foldkitInputs,
    toView: ({ nav, items }) =>
      h.nav(
        [
          ...nav,
          h.DataAttribute('slot', 'nav'),
          h.DataAttribute('orientation', orientation),
          h.Class(cn(NAV_CLASS_NAME[orientation], className)),
        ],
        [
          h.ul(
            [h.Class(LIST_CLASS_NAME[orientation])],
            pipe(
              items,
              Array.map(({ value, index, isCurrent, link }) => {
                const context: ItemContext = { isCurrent, index }

                return h.li(
                  [h.Class(ITEM_CLASS_NAME[orientation])],
                  [
                    h.a(
                      [
                        ...link,
                        h.DataAttribute('slot', 'nav-link'),
                        h.Class(
                          cn(LINK_CLASS_NAME[orientation], itemClassName),
                        ),
                        ...(Predicate.isUndefined(itemToAttributes)
                          ? []
                          : itemToAttributes(value, context)),
                      ],
                      [
                        Predicate.isUndefined(itemToIcon)
                          ? h.empty
                          : itemToIcon(value, context),
                        h.span([], itemToContent(value, context)),
                      ],
                    ),
                  ],
                )
              }),
            ),
          ),
        ],
      ),
  })
}
