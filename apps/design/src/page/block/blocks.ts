import { Array, pipe } from 'effect'
import { Submodel } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Button, Typography } from '@robotina/ui'

import { blockRouter } from '../../route'
import { type BlocksEntry, type Message, type Model, blocks } from './registry'

const blockSection = (
  entry: BlocksEntry,
  model: Model,
  h: HtmlBuilder<Message>,
): Html =>
  h.section(
    [h.Id(entry.slug), h.Class('flex flex-col gap-3')],
    [
      h.div(
        [h.Class('flex items-end justify-between gap-4')],
        [
          h.div(
            [h.Class('flex flex-col gap-1')],
            [
              h.h2([h.Class(Typography.h4)], [entry.meta.title]),
              h.p([h.Class(Typography.muted)], [entry.meta.description]),
            ],
          ),
          h.a(
            [
              h.Href(blockRouter({ slug: entry.slug })),
              h.Class(Button.className({ variant: 'outline', size: 'sm' })),
            ],
            ['Open full screen'],
          ),
        ],
      ),
      h.div(
        [
          h.Class(
            'h-[560px] overflow-auto rounded-lg bg-background ring-1 ring-foreground/10',
          ),
        ],
        [entry.view(model, h)],
      ),
    ],
  )

export const view = Submodel.defineView<Model, Message>((model, h) =>
  h.div(
    [
      h.Class(
        'mx-auto flex max-w-screen-2xl flex-col gap-12 px-4 py-8 sm:px-6',
      ),
    ],
    [
      h.div(
        [h.Class('flex flex-col gap-1')],
        [
          h.h1([h.Class(Typography.h3)], ['Blocks']),
          h.p(
            [h.Class(Typography.muted)],
            ['Whole screens assembled from the components, ready to copy.'],
          ),
        ],
      ),
      ...pipe(
        blocks,
        Array.map(entry => blockSection(entry, model, h)),
      ),
    ],
  ),
)
