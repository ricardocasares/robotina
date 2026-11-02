import type { Html, HtmlBuilder } from 'foldkit/html'

import { Button, Card, Typography } from '@robotina/ui'

import { DEFAULT_KIND } from '../domain/modelCatalogue'
import { mark } from '../layout/logo'
import type { Message } from '../message'
import { settingsModelsRouter } from '../route'

/** The landing page: a welcome card that points at the models. */
export const view = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('mx-auto flex max-w-2xl flex-col gap-6 p-4 md:p-6')],
    [
      Card.view(
        {
          children: [
            Card.header(
              {
                children: [
                  mark('mb-2 size-8 text-brand', h),
                  h.h1(
                    [h.Class(Typography.h4)],
                    ['Robotina runs its models in your browser'],
                  ),
                ],
              },
              h,
            ),
            Card.content(
              {
                children: [
                  h.p(
                    [h.Class(Typography.muted)],
                    [
                      'Pick a language model to chat and draft replies and a decision model to triage your chats. Each one is downloaded once, kept in this browser, and answers without sending your messages anywhere.',
                    ],
                  ),
                ],
              },
              h,
            ),
            Card.footer(
              {
                children: [
                  h.a(
                    [
                      h.Href(settingsModelsRouter({ kind: DEFAULT_KIND })),
                      h.Class(Button.className({ size: 'lg' })),
                    ],
                    ['Choose models'],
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
