import { Array, Match, pipe } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { cn } from '@robotina/ui'

import { Message } from '../message'
import type { Model } from '../model'
import {
  type AppRoute,
  blocksRouter,
  componentsRouter,
  homeRouter,
  showcaseRouter,
} from '../route'
import * as ThemeMenu from '../themeMenu'
import { wordmark } from './logo'

type NavItem = Readonly<{
  label: string
  href: string
  isCurrent: (route: AppRoute) => boolean
}>

const NAV_ITEMS: ReadonlyArray<NavItem> = [
  {
    label: 'Showcase',
    href: showcaseRouter(),
    isCurrent: route => route._tag === 'Showcase',
  },
  {
    label: 'Components',
    href: componentsRouter(),
    isCurrent: route =>
      Match.value(route).pipe(
        Match.tag('Components', 'Component', () => true),
        Match.orElse(() => false),
      ),
  },
  {
    label: 'Blocks',
    href: blocksRouter(),
    isCurrent: route =>
      Match.value(route).pipe(
        Match.tag('Blocks', 'Block', () => true),
        Match.orElse(() => false),
      ),
  },
]

const navLinkClassName =
  'rounded-md px-2 py-1 text-xs/relaxed font-medium text-muted-foreground transition-colors hover:text-foreground data-current:text-foreground'

const navLink = (
  item: NavItem,
  route: AppRoute,
  h: HtmlBuilder<Message>,
): Html => {
  const isCurrent = item.isCurrent(route)
  return h.a(
    [
      h.Href(item.href),
      h.Class(navLinkClassName),
      ...(isCurrent
        ? [h.AriaCurrent('page'), h.DataAttribute('current', '')]
        : []),
    ],
    [item.label],
  )
}

export const view = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.header(
    [
      h.Class(
        cn(
          'sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur',
        ),
      ),
    ],
    [
      h.div(
        [
          h.Class(
            'mx-auto flex h-12 max-w-screen-2xl items-center gap-2 px-4 sm:gap-4 sm:px-6',
          ),
        ],
        [
          h.a(
            [h.Href(homeRouter()), h.Class('flex shrink-0 items-center gap-2')],
            [wordmark(h)],
          ),
          h.nav(
            [
              h.AriaLabel('Main'),
              h.Class(
                'flex min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap [scrollbar-width:none]',
              ),
            ],
            pipe(
              NAV_ITEMS,
              Array.map(item => navLink(item, model.route, h)),
            ),
          ),
          h.div(
            [h.Class('ml-auto flex shrink-0 items-center gap-2')],
            [ThemeMenu.view(model, h)],
          ),
        ],
      ),
    ],
  )
