import { Match, Option } from 'effect'
import type { Document, Html, HtmlBuilder } from 'foldkit/html'

import { COMPONENTS } from './catalogue'
import * as Header from './layout/header'
import * as Sidebar from './layout/sidebar'
import { Message } from './message'
import type { Model } from './model'
import * as BlockPage from './page/block/block'
import * as BlocksPage from './page/block/blocks'
import * as ComponentPage from './page/component/page'
import * as Components from './page/components'
import * as Home from './page/home'
import * as NotFound from './page/notFound'
import * as ShowcasePage from './page/showcase/page'

const SITE_TITLE = 'Robotina Design'

const title = (model: Model): string =>
  Match.value(model.route).pipe(
    Match.tag('Home', () => SITE_TITLE),
    Match.tag('Showcase', () => `Showcase | ${SITE_TITLE}`),
    Match.tag('Components', () => `Components | ${SITE_TITLE}`),
    Match.tag('Component', ({ slug }) =>
      Option.match(
        Option.fromNullishOr(COMPONENTS.find(entry => entry.slug === slug)),
        {
          onNone: () => `Components | ${SITE_TITLE}`,
          onSome: entry => `${entry.name} | ${SITE_TITLE}`,
        },
      ),
    ),
    Match.tag('Blocks', () => `Blocks | ${SITE_TITLE}`),
    Match.tag('Block', ({ slug }) => `${slug} | Blocks | ${SITE_TITLE}`),
    Match.tag('NotFound', () => `Not found | ${SITE_TITLE}`),
    Match.exhaustive,
  )

const main = (model: Model, h: HtmlBuilder<Message>): Html =>
  Match.value(model.route).pipe(
    Match.tagsExhaustive({
      Home: () => Home.view(h),

      Showcase: () =>
        Option.match(model.maybeShowcase, {
          onNone: () => h.empty,
          onSome: showcase =>
            h.submodel({
              slotId: 'showcase',
              model: showcase,
              view: ShowcasePage.view,
              toParentMessage: message =>
                Message.GotShowcaseMessage({ message }),
            }),
        }),

      Components: () => Components.view(h),

      Component: ({ slug }) =>
        h.div(
          [h.Class('mx-auto flex max-w-screen-2xl flex-col px-4 sm:px-6')],
          [
            Sidebar.mobileView(slug, h),
            h.div(
              [h.Class('flex gap-8')],
              [
                Sidebar.view(slug, h),
                Option.match(model.maybeComponent, {
                  onNone: () => NotFound.view(`/components/${slug}`, h),
                  onSome: page =>
                    h.submodel({
                      slotId: `component-${slug}`,
                      model: page,
                      view: ComponentPage.view,
                      toParentMessage: message =>
                        Message.GotComponentMessage({ message }),
                    }),
                }),
              ],
            ),
          ],
        ),

      Blocks: () =>
        Option.match(model.maybeBlocks, {
          onNone: () => h.empty,
          onSome: blocks =>
            h.submodel({
              slotId: 'blocks',
              model: blocks,
              view: BlocksPage.view,
              toParentMessage: message => Message.GotBlocksMessage({ message }),
            }),
        }),

      Block: ({ slug }) =>
        Option.match(model.maybeBlocks, {
          onNone: () => h.empty,
          onSome: blocks =>
            h.submodel({
              slotId: `block-${slug}`,
              model: blocks,
              view: BlockPage.view,
              viewInputs: { slug },
              toParentMessage: message => Message.GotBlocksMessage({ message }),
            }),
        }),

      NotFound: ({ path }) => NotFound.view(path, h),
    }),
  )

export const view = (model: Model, h: HtmlBuilder<Message>): Document => ({
  title: title(model),
  body: h.div(
    [h.Class('min-h-screen bg-background text-foreground')],
    [Header.view(model, h), h.main([], [main(model, h)])],
  ),
})
