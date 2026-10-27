import { Array, pipe } from 'effect'
import { Submodel } from 'foldkit'

import { Typography } from '@robotina/ui'

import { type Message, type Model, cards } from './registry'

/**
 * The showcase: every card at once in a masonry, each a Submodel with its own
 * state, the way shadcn's create page lays out its examples.
 */
export const view = Submodel.defineView<Model, Message>((model, h) =>
  h.div(
    [h.Class('mx-auto flex max-w-screen-2xl flex-col gap-6 px-4 py-8 sm:px-6')],
    [
      h.div(
        [h.Class('flex flex-col gap-1')],
        [
          h.h1([h.Class(Typography.h3)], ['Showcase']),
          h.p(
            [h.Class(Typography.muted)],
            ['Everyday Robotina tasks, each composed from the components.'],
          ),
        ],
      ),
      h.div(
        [h.Class('columns-1 gap-4 md:columns-2 xl:columns-3 2xl:columns-4')],
        pipe(
          cards,
          Array.map(card =>
            h.keyed('div')(
              card.slug,
              [h.Class('mb-4 break-inside-avoid')],
              [card.view(model, h)],
            ),
          ),
        ),
      ),
    ],
  ),
)
