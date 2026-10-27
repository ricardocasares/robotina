import { Array, Option } from 'effect'
import { Submodel } from 'foldkit'

import { Button } from '@robotina/ui'

import { blocksRouter } from '../../route'
import { type Message, type Model, blocks } from './registry'

export type ViewInputs = Readonly<{ slug: string }>

/** One block at full width, as it would ship. */
export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { slug }, h) =>
    Option.match(
      Array.findFirst(blocks, entry => entry.slug === slug),
      {
        onNone: () =>
          h.div(
            [
              h.Class(
                'mx-auto flex max-w-3xl flex-col items-start gap-4 px-4 py-16',
              ),
            ],
            [
              h.p(
                [h.Class('text-sm text-muted-foreground')],
                [`There is no block called "${slug}".`],
              ),
              h.a(
                [
                  h.Href(blocksRouter()),
                  h.Class(Button.className({ variant: 'outline' })),
                ],
                ['All blocks'],
              ),
            ],
          ),
        onSome: entry =>
          h.div([h.Class('h-[calc(100vh-3rem)]')], [entry.view(model, h)]),
      },
    ),
)
