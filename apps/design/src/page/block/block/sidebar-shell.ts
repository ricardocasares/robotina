import { Array, Match, Option, Schema, pipe } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Card, Skeleton, Typography } from '@robotina/ui'

import type { BlockEntry } from '../../../catalogue'
import * as Sidebar from './sidebar'

export const meta: BlockEntry = {
  slug: 'sidebar-shell',
  title: 'Sidebar shell',
  description:
    'The app frame: a collapsible sidebar, a header with breadcrumbs and the content area.',
}

// MODEL

export const Model = Schema.Struct({ shell: Sidebar.Model })
export type Model = typeof Model.Type

export const init = (): Model => ({
  shell: Sidebar.init({
    id: 'shell-block',
    maybeSection: Option.some('Chats'),
  }),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotShellMessage: { message: Sidebar.Message },
})
export type Message = typeof Message.Type

// UPDATE

const foldShell = Update.foldChild({
  update: Sidebar.update,
  read: (model: Model) => Option.some(model.shell),
  write: (model, nextShell) => modifyFields(model, { shell: () => nextShell }),
  toParentMessage: message => Message.GotShellMessage({ message }),
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotShellMessage: ({ message: shellMessage }) =>
      foldShell(model, shellMessage),
  })

// VIEW

type Page = Readonly<{
  trail: ReadonlyArray<Sidebar.Crumb>
  title: string
  summary: string
}>

const pageOf = (section: Sidebar.Section): Page =>
  Match.value(section).pipe(
    Match.withReturnType<Page>(),
    Match.when('Chats', () => ({
      trail: [{ label: 'Chats', href: '#nav-chats' }],
      title: 'Ana Souza',
      summary: 'Last seen today at 09:41, on her phone.',
    })),
    Match.when('Contacts', () => ({
      trail: [{ label: 'Contacts', href: '#nav-contacts' }],
      title: 'Ana Souza',
      summary: 'Design lead at Studio Casa. In 4 shared groups.',
    })),
    Match.when('Agent', () => ({
      trail: [{ label: 'Agent', href: '#nav-agent' }],
      title: 'Reply drafts',
      summary: '3 replies are waiting for your approval.',
    })),
    Match.when('Models', () => ({
      trail: [{ label: 'Models', href: '#nav-models' }],
      title: 'Qwen3 0.6B',
      summary: 'Runs on this device with WebGPU. 350 MB.',
    })),
    Match.when('Settings', () => ({
      trail: [{ label: 'Settings', href: '#nav-settings' }],
      title: 'Profile',
      summary: 'How you appear to the people you message.',
    })),
    Match.exhaustive,
  )

const currentPage = (model: Model): Page =>
  pageOf(Option.getOrElse(model.shell.maybeSection, () => 'Chats'))

const SKELETON_WIDTHS: ReadonlyArray<string> = ['w-full', 'w-4/5', 'w-3/5']

const placeholderCard = (
  title: string,
  description: string,
  h: HtmlBuilder<Message>,
): Html =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: [title] }, h),
              Card.description({ children: [description] }, h),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-2',
            children: pipe(
              SKELETON_WIDTHS,
              Array.map(width =>
                Skeleton.view({ className: `h-3 ${width}` }, h),
              ),
            ),
          },
          h,
        ),
      ],
    },
    h,
  )

const content = (page: Page, h: HtmlBuilder<Message>): ReadonlyArray<Html> => [
  h.div(
    [h.Class('@container flex flex-col gap-4 p-4')],
    [
      h.div(
        [h.Class('flex flex-col gap-1')],
        [
          h.h1([h.Class(Typography.h4)], [page.title]),
          h.p([h.Class(Typography.muted)], [page.summary]),
        ],
      ),
      h.div(
        [h.Class('grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-3')],
        [
          placeholderCard(
            'Recent messages',
            'The last things you exchanged.',
            h,
          ),
          placeholderCard('Shared media', 'Photos, voice notes and files.', h),
          placeholderCard('Agent notes', 'What the agent remembers here.', h),
        ],
      ),
    ],
  ),
]

export const view = Submodel.defineView<Model, Message>((model, h) => {
  const page = currentPage(model)

  return h.submodel({
    slotId: 'shell',
    model: model.shell,
    view: Sidebar.view,
    viewInputs: {
      trail: page.trail,
      page: page.title,
      toContent: () => content(page, h),
    },
    toParentMessage: message => Message.GotShellMessage({ message }),
  })
})
