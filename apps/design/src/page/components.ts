import { Array, pipe } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Badge, Card, Typography } from '@whatsabi/ui'

import {
  COMPONENTS,
  type ComponentEntry,
  GROUPS,
  type Group,
} from '../catalogue'
import type { Message } from '../message'
import { componentRouter } from '../route'

const componentCard = (entry: ComponentEntry, h: HtmlBuilder<Message>): Html =>
  h.a(
    [
      h.Href(componentRouter({ slug: entry.slug })),
      h.Class(
        'block rounded-lg outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/30',
      ),
    ],
    [
      Card.view(
        {
          size: 'sm',
          className: 'h-full transition-colors hover:bg-muted/40',
          children: [
            Card.header(
              {
                children: [
                  Card.title({ children: [entry.name] }, h),
                  Card.description({ children: [entry.summary] }, h),
                  Card.action(
                    {
                      children: [
                        Badge.view(
                          {
                            variant:
                              entry.kind === 'Whatsabi'
                                ? 'outline'
                                : 'secondary',
                            children: [entry.kind],
                          },
                          h,
                        ),
                      ],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
          ],
        },
        h,
      ),
    ],
  )

const groupSection = (group: Group, h: HtmlBuilder<Message>): Html =>
  h.section(
    [h.Class('flex flex-col gap-3')],
    [
      h.h2([h.Class(Typography.h4)], [group]),
      h.div(
        [h.Class('grid gap-3 sm:grid-cols-2 lg:grid-cols-3')],
        pipe(
          COMPONENTS,
          Array.filter(entry => entry.group === group),
          Array.map(entry => componentCard(entry, h)),
        ),
      ),
    ],
  )

export const view = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class(
        'mx-auto flex max-w-screen-xl flex-col gap-10 px-4 py-10 sm:px-6',
      ),
    ],
    [
      h.div(
        [h.Class('flex flex-col gap-2')],
        [
          h.h1([h.Class(Typography.h2)], ['Components']),
          h.p(
            [h.Class(Typography.muted)],
            [
              `${COMPONENTS.length} components: Foldkit UI behaviour with Mira styling, plus the primitives Foldkit UI leaves to you.`,
            ],
          ),
        ],
      ),
      ...pipe(
        GROUPS,
        Array.map(group => groupSection(group, h)),
      ),
    ],
  )
