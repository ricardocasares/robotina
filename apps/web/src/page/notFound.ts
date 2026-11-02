import type { Html, HtmlBuilder } from 'foldkit/html'

import { Button, Typography } from '@robotina/ui'

import type { Message } from '../message'
import { homeRouter } from '../route'

/** The fallback for an address no route matches. */
export const view = (path: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('mx-auto flex max-w-2xl flex-col items-start gap-4 p-4 md:p-6')],
    [
      h.h1([h.Class(Typography.h3)], ['Page not found']),
      h.p([h.Class(Typography.muted)], [`There is nothing at "${path}".`]),
      h.a(
        [
          h.Href(homeRouter()),
          h.Class(Button.className({ variant: 'outline' })),
        ],
        ['Go home'],
      ),
    ],
  )
