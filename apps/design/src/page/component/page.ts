import { Array, Option } from 'effect'
import { Submodel } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'

import * as Markdown from '@foldkit/markdown'
import { Badge, Button } from '@robotina/ui'

import { COMPONENTS, type ComponentEntry } from '../../catalogue'
import { islandAttributes } from '../../islands'
import { proseViews } from '../../prose'
import { componentsRouter } from '../../route'
import {
  type Message,
  type Model,
  documentOf,
  renderDemo,
  sourceOf,
} from './registry'

const FOLDKIT_DOCS_ORIGIN = 'https://foldkit.dev'

const demoFrame = (demo: Html, h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class(
        'my-4 flex min-h-32 items-center justify-center rounded-lg bg-background p-6 ring-1 ring-foreground/10',
      ),
    ],
    [demo],
  )

const sourceView = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(sourceOf(model.slug), {
    onNone: () => h.empty,
    onSome: source =>
      h.details(
        [h.Class('my-4 rounded-lg ring-1 ring-foreground/10')],
        [
          h.summary(
            [
              h.Class(
                'cursor-pointer px-4 py-2 text-xs/relaxed font-medium select-none',
              ),
            ],
            ['Demo source'],
          ),
          h.pre(
            [
              h.Class(
                'overflow-x-auto border-t border-border px-4 py-3 font-mono text-xs/relaxed',
              ),
            ],
            [h.code([], [source])],
          ),
        ],
      ),
  })

const pageHeader = (entry: ComponentEntry, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('mb-6 flex items-center gap-2')],
    [
      Badge.view(
        {
          variant: entry.kind === 'Robotina' ? 'outline' : 'secondary',
          children: [
            entry.kind === 'Robotina' ? 'Built in @robotina/ui' : 'Foldkit UI',
          ],
        },
        h,
      ),
      Option.match(Option.fromNullishOr(entry.foldkitDocs), {
        onNone: () => h.empty,
        onSome: path =>
          h.a(
            [
              h.Href(`${FOLDKIT_DOCS_ORIGIN}/${path}`),
              h.Target('_blank'),
              h.Rel('noreferrer'),
              h.Class(Button.className({ variant: 'link', size: 'xs' })),
            ],
            ['Foldkit docs ↗'],
          ),
      }),
    ],
  )

const missingPage = (slug: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-start gap-4 py-16')],
    [
      h.p(
        [h.Class('text-sm text-muted-foreground')],
        [`There is no component called "${slug}".`],
      ),
      h.a(
        [
          h.Href(componentsRouter()),
          h.Class(Button.className({ variant: 'outline' })),
        ],
        ['All components'],
      ),
    ],
  )

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Option.match(
    Option.all([
      Array.findFirst(COMPONENTS, entry => entry.slug === model.slug),
      documentOf(model.slug),
    ]),
    {
      onNone: () => missingPage(model.slug, h),
      onSome: ([entry, raw]) =>
        h.article(
          [h.Class('min-w-0 max-w-3xl flex-1 py-8')],
          [
            pageHeader(entry, h),
            Markdown.view(Markdown.decodeDocument(raw), {
              views: proseViews,
              islands: Markdown.islandsFor(islandAttributes, {
                Demo: ({ name }) => demoFrame(renderDemo(model, name, h), h),
                Source: () => sourceView(model, h),
              }),
            }),
          ],
        ),
    },
  ),
)
