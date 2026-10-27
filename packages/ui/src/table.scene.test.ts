import { Option, Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import {
  all,
  click,
  expect,
  expectAll,
  given,
  role,
  scene,
  selector,
  text,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Table from './table'

const Message = defineMessageUnion({
  ClickedConversation: { name: Schema.String },
})
type Message = typeof Message.Type

const Model = Schema.Struct({
  maybeSelectedName: Schema.Option(Schema.String),
})
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedConversation: ({ name }) => ({
      model: modifyFields(model, {
        maybeSelectedName: () => Option.some(name),
      }),
    }),
  })

type Options = Readonly<{
  hasCaption?: boolean
  hasFooter?: boolean
  className?: string
  containerClassName?: string
}>

const conversations = [
  { name: 'Ada Lovelace', unread: '3' },
  { name: 'Grace Hopper', unread: '0' },
]

const view =
  ({ hasCaption = true, hasFooter = false, ...options }: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Table.view(
      {
        ...(hasCaption ? { caption: ['Recent conversations'] } : {}),
        head: [
          Table.row(
            {
              children: [
                Table.head({ children: ['Contact'] }, h),
                Table.head(
                  { children: ['Unread'], className: 'text-right' },
                  h,
                ),
              ],
            },
            h,
          ),
        ],
        body: conversations.map(({ name, unread }) =>
          Table.row(
            {
              key: name,
              isSelected: Option.contains(model.maybeSelectedName, name),
              attributes: [h.OnClick(Message.ClickedConversation({ name }))],
              children: [
                Table.cell({ children: [name] }, h),
                Table.cell({ children: [unread], className: 'text-right' }, h),
              ],
            },
            h,
          ),
        ),
        ...(hasFooter
          ? {
              footer: [
                Table.row(
                  {
                    children: [
                      Table.cell({ children: ['Total unread'], colSpan: 2 }, h),
                    ],
                  },
                  h,
                ),
              ],
            }
          : {}),
        ...options,
      },
      h,
    )

const noneSelected: Model = { maybeSelectedName: Option.none() }

const table = role('table')
const grace = role('row', { name: /Grace Hopper/ })
const ada = role('row', { name: /Ada Lovelace/ })

describe('Table', () => {
  test('renders the container, the table and the sections', () => {
    scene(
      { update, view: view() },
      given(noneSelected),
      expect(selector('div.relative.w-full')).toHaveClass('overflow-x-auto'),
      expect(table).toHaveClass('w-full'),
      expect(table).toHaveClass('caption-bottom'),
      expect(table).toHaveClass('text-xs/relaxed'),
      expect(selector('thead')).toHaveClass('[&_tr]:border-b'),
      expect(selector('tbody')).toHaveClass('[&_tr:last-child]:border-0'),
      expect(selector('tfoot')).toBeAbsent(),
    )
  })

  test('the caption names the table', () => {
    scene(
      { update, view: view() },
      given(noneSelected),
      expect(selector('caption')).toHaveText('Recent conversations'),
      expect(selector('caption')).toHaveClass('text-muted-foreground'),
      expect(table).toHaveAccessibleName('Recent conversations'),
    )
  })

  test('without a caption the table has no caption element', () => {
    scene(
      { update, view: view({ hasCaption: false }) },
      given(noneSelected),
      expect(selector('caption')).toBeAbsent(),
    )
  })

  test('head cells are column headers in the muted header style', () => {
    scene(
      { update, view: view() },
      given(noneSelected),
      expect(role('columnheader', { name: 'Contact' })).toHaveAttr(
        'scope',
        'col',
      ),
      expect(role('columnheader', { name: 'Contact' })).toHaveClass('h-7'),
      expect(role('columnheader', { name: 'Contact' })).toHaveClass(
        'text-muted-foreground',
      ),
      expect(role('columnheader', { name: 'Unread' })).toHaveClass(
        'text-right',
      ),
    )
  })

  test('cells carry the padding and the consumer className', () => {
    scene(
      { update, view: view() },
      given(noneSelected),
      expect(role('cell', { name: 'Ada Lovelace' })).toHaveClass('p-2'),
      expect(role('cell', { name: 'Ada Lovelace' })).toHaveClass(
        'whitespace-nowrap',
      ),
      expect(role('cell', { name: '3' })).toHaveClass('text-right'),
    )
  })

  test('rows are not selected until the consumer says so', () => {
    scene(
      { update, view: view() },
      given(noneSelected),
      expect(ada).toHaveClass('hover:bg-muted/50'),
      expect(ada).toHaveClass('data-selected:bg-muted'),
      expect(ada).not.toHaveAttr('data-selected'),
      expectAll(all.selector('tr[data-selected]')).toBeEmpty(),
    )
  })

  test('a selected row carries data-selected and only that row', () => {
    scene(
      { update, view: view() },
      given({ maybeSelectedName: Option.some('Grace Hopper') }),
      expect(grace).toHaveAttr('data-selected', ''),
      expect(ada).not.toHaveAttr('data-selected'),
    )
  })

  test('a row handler dispatches the Message and moves the selection', () => {
    scene(
      { update, view: view() },
      given(noneSelected),
      click(ada),
      expect(ada).toHaveAttr('data-selected', ''),
      expect(grace).not.toHaveAttr('data-selected'),
    )
  })

  test('the footer renders in a tfoot with its own cell', () => {
    scene(
      { update, view: view({ hasFooter: true }) },
      given(noneSelected),
      expect(selector('tfoot')).toHaveClass('bg-muted/50'),
      expect(selector('tfoot')).toHaveClass('font-medium'),
      expect(text('Total unread')).toExist(),
      expect(selector('tfoot td')).toHaveClass('p-2'),
    )
  })

  test('className and containerClassName reach the table and its container', () => {
    scene(
      {
        update,
        view: view({ className: 'text-sm', containerClassName: 'max-h-40' }),
      },
      given(noneSelected),
      expect(table).toHaveClass('text-sm'),
      expect(table).not.toHaveClass('text-xs/relaxed'),
      expect(selector('div.relative.w-full')).toHaveClass('max-h-40'),
    )
  })
})
