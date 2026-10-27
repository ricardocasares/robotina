import { Array, Match, Schema, pipe } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Breadcrumb, Button, Icon } from '@robotina/ui'

// MODEL

type Crumb = Readonly<{ label: string; href: string }>

export const Model = Schema.Struct({ isTrailExpanded: Schema.Boolean })
export type Model = typeof Model.Type

export const init = (): Model => ({ isTrailExpanded: false })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedExpandTrail: {},
  ClickedCollapseTrail: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedExpandTrail: () => ({
      model: modifyFields(model, { isTrailExpanded: () => true }),
    }),

    ClickedCollapseTrail: () => ({
      model: modifyFields(model, { isTrailExpanded: () => false }),
    }),
  })

// VIEW

const crumbLink = (crumb: Crumb, h: HtmlBuilder<Message>): Html =>
  Breadcrumb.item(
    {
      children: [
        Breadcrumb.link({ href: crumb.href, children: [crumb.label] }, h),
      ],
    },
    h,
  )

const currentPage = (label: string, h: HtmlBuilder<Message>): Html =>
  Breadcrumb.item({ children: [Breadcrumb.page({ children: [label] }, h)] }, h)

const trail = (
  items: ReadonlyArray<Html>,
  separator: Breadcrumb.SeparatorConfig,
  h: HtmlBuilder<Message>,
): Html =>
  Breadcrumb.view(
    {
      children: [
        Breadcrumb.list(
          {
            children: pipe(
              items,
              Array.intersperse(Breadcrumb.separator(separator, h)),
            ),
          },
          h,
        ),
      ],
    },
    h,
  )

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  trail(
    [
      crumbLink({ label: 'Home', href: '#home' }, h),
      crumbLink({ label: 'Chats', href: '#chats' }, h),
      currentPage('Ana Souza', h),
    ],
    {},
    h,
  )

const separatorDemo = (h: HtmlBuilder<Message>): Html =>
  trail(
    [
      crumbLink({ label: 'Settings', href: '#settings' }, h),
      crumbLink({ label: 'Linked devices', href: '#linked-devices' }, h),
      currentPage('This laptop', h),
    ],
    { children: ['/'] },
    h,
  )

const hiddenCrumbs: ReadonlyArray<Crumb> = [
  { label: 'Work', href: '#work' },
  { label: '2026', href: '#2026' },
]

const ellipsisButton = (h: HtmlBuilder<Message>): Html =>
  Breadcrumb.item(
    {
      children: [
        h.button(
          [
            h.Type('button'),
            h.AriaLabel('Show all pages'),
            h.OnClick(Message.ClickedExpandTrail()),
            h.Class(
              Button.className({
                variant: 'ghost',
                size: 'icon-xs',
              }),
            ),
          ],
          [Breadcrumb.ellipsis({}, h)],
        ),
      ],
    },
    h,
  )

const collapsedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-start gap-3')],
    [
      trail(
        [
          crumbLink({ label: 'Chats', href: '#chats' }, h),
          ...(model.isTrailExpanded
            ? pipe(
                hiddenCrumbs,
                Array.map(crumb => crumbLink(crumb, h)),
              )
            : [ellipsisButton(h)]),
          currentPage('Design review', h),
        ],
        {},
        h,
      ),
      model.isTrailExpanded
        ? Button.view(
            {
              onClick: Message.ClickedCollapseTrail(),
              variant: 'link',
              size: 'xs',
              children: ['Collapse the trail'],
            },
            h,
          )
        : h.empty,
    ],
  )

const composedDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class(
        'flex w-full max-w-md items-center justify-between gap-4 rounded-lg px-3 py-2 ring-1 ring-foreground/10',
      ),
    ],
    [
      trail(
        [
          crumbLink({ label: 'Chats', href: '#chats' }, h),
          crumbLink({ label: 'Work', href: '#work' }, h),
          currentPage('Design review', h),
        ],
        {},
        h,
      ),
      h.a(
        [
          h.Href('#design-review-info'),
          h.AriaLabel('Chat info'),
          h.Class(Button.className({ variant: 'ghost', size: 'icon-sm' })),
        ],
        [Icon.info('')],
      ),
    ],
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Breadcrumb.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.withReturnType<Html>(),
      Match.when('basic', () => basicDemo(h)),
      Match.when('separator', () => separatorDemo(h)),
      Match.when('collapsed', () => collapsedDemo(model, h)),
      Match.when('composed', () => composedDemo(h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
