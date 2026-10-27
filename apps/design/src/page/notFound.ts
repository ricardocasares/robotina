import type { Html, HtmlBuilder } from 'foldkit/html'

import { Button, Typography } from '@whatsabi/ui'

import type { Message } from '../message'
import { homeRouter } from '../route'

export const view = (path: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class(
        'mx-auto flex max-w-3xl flex-col items-start gap-4 px-4 py-16 sm:px-6',
      ),
    ],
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
