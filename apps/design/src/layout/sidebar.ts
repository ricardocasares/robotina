import { Array, pipe } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Badge, Button } from '@robotina/ui'

import {
  COMPONENTS,
  type ComponentEntry,
  GROUPS,
  type Group,
} from '../catalogue'
import type { Message } from '../message'
import { componentRouter } from '../route'

const linkClassName =
  'flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs/relaxed text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-current:bg-muted data-current:font-medium data-current:text-foreground'

const componentLink = (
  entry: ComponentEntry,
  currentSlug: string,
  h: HtmlBuilder<Message>,
): Html => {
  const isCurrent = entry.slug === currentSlug
  return h.li(
    [],
    [
      h.a(
        [
          h.Href(componentRouter({ slug: entry.slug })),
          h.Class(linkClassName),
          ...(isCurrent
            ? [h.AriaCurrent('page'), h.DataAttribute('current', '')]
            : []),
        ],
        [
          h.span([], [entry.name]),
          entry.kind === 'Robotina'
            ? Badge.view({ variant: 'outline', children: ['new'] }, h)
            : h.empty,
        ],
      ),
    ],
  )
}

const groupSection = (
  group: Group,
  currentSlug: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.section(
    [h.Class('mb-4')],
    [
      h.h3(
        [
          h.Class(
            'mb-1 px-2 text-[0.625rem] font-medium tracking-wider text-muted-foreground uppercase',
          ),
        ],
        [group],
      ),
      h.ul(
        [h.Class('flex flex-col gap-px')],
        pipe(
          COMPONENTS,
          Array.filter(entry => entry.group === group),
          Array.map(entry => componentLink(entry, currentSlug, h)),
        ),
      ),
    ],
  )

/** The phone-width stand-in for the sidebar: a scrolling row of chips. */
export const mobileView = (
  currentSlug: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.nav(
    [
      h.AriaLabel('Components'),
      h.Class(
        'flex gap-1 overflow-x-auto border-b border-border py-2 whitespace-nowrap [scrollbar-width:none] md:hidden',
      ),
    ],
    pipe(
      COMPONENTS,
      Array.map(entry =>
        h.a(
          [
            h.Href(componentRouter({ slug: entry.slug })),
            h.Class(
              Button.className({
                variant: entry.slug === currentSlug ? 'secondary' : 'ghost',
                size: 'xs',
              }),
            ),
            ...(entry.slug === currentSlug ? [h.AriaCurrent('page')] : []),
          ],
          [entry.name],
        ),
      ),
    ),
  )

export const view = (currentSlug: string, h: HtmlBuilder<Message>): Html =>
  h.nav(
    [
      h.AriaLabel('Components'),
      h.Class(
        'sticky top-12 hidden h-[calc(100vh-3rem)] w-56 shrink-0 overflow-y-auto border-r border-border py-4 pr-2 md:block',
      ),
    ],
    pipe(
      GROUPS,
      Array.map(group => groupSection(group, currentSlug, h)),
    ),
  )
