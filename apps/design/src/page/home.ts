import type { Html, HtmlBuilder } from 'foldkit/html'

import { Button, Typography } from '@whatsabi/ui'

import { mark } from '../layout/logo'
import type { Message } from '../message'
import { blocksRouter, componentsRouter, showcaseRouter } from '../route'

export const view = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class(
        'mx-auto flex max-w-3xl flex-col items-start gap-6 px-4 py-16 sm:px-6',
      ),
    ],
    [
      mark('size-12 text-brand', h),
      h.h1([h.Class(Typography.h1)], ['The Whatsabi design system']),
      h.p(
        [h.Class(Typography.lead)],
        [
          'Foldkit UI components dressed in the shadcn Mira style: compact, neutral, and headless underneath. Every component is a class string you pass to ',
          h.code([h.Class(Typography.inlineCode)], ['toView']),
          ', and every page here is built from them.',
        ],
      ),
      h.div(
        [h.Class('flex flex-wrap gap-2')],
        [
          h.a(
            [
              h.Href(showcaseRouter()),
              h.Class(Button.className({ size: 'lg' })),
            ],
            ['Showcase'],
          ),
          h.a(
            [
              h.Href(componentsRouter()),
              h.Class(Button.className({ variant: 'outline', size: 'lg' })),
            ],
            ['Components'],
          ),
          h.a(
            [
              h.Href(blocksRouter()),
              h.Class(Button.className({ variant: 'outline', size: 'lg' })),
            ],
            ['Blocks'],
          ),
        ],
      ),
    ],
  )
