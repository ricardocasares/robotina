import { Array, Schema, Stream } from 'effect'
import type { HtmlBuilder } from 'foldkit/html'
import * as Mount from 'foldkit/mount'
import {
  Mount as SceneMount,
  all,
  expect,
  expectAll,
  first,
  given,
  last,
  scene,
  selector,
  text,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import * as Item from './item'
import * as VirtualList from './virtualList'

type Row = Readonly<{ id: number; name: string }>

const rows: ReadonlyArray<Row> = Array.makeBy(10, id => ({
  id,
  name: `Contact ${id}`,
}))

const ROW_HEIGHT = 30

const ObserveVirtualList = Mount.defineStream('ObserveVirtualList', {
  args: { id: Schema.String },
  messages: [VirtualList.Message.MeasuredRows],
  execute: () => Stream.never,
})

const acknowledgeObserver = SceneMount.resolve(
  ObserveVirtualList({ id: 'messages' }),
  VirtualList.Message.MeasuredRows({ measurements: [] }),
)

type Options = Readonly<{
  className?: string
  rowClassName?: string
}>

const update = (model: VirtualList.Model, message: VirtualList.Message) =>
  VirtualList.update(model, message)

const view =
  (options: Options = {}) =>
  (model: VirtualList.Model, h: HtmlBuilder<VirtualList.Message>) =>
    VirtualList.view<Row>()(
      model,
      {
        items: rows,
        itemToKey: row => String(row.id),
        itemToContent: row => [
          Item.content(
            { children: [Item.title({ children: [row.name] }, h)] },
            h,
          ),
        ],
        label: 'Contacts',
        overscan: 0,
        ...options,
      },
      h,
    )

const unmeasured = VirtualList.init({ id: 'messages', rowHeightPx: ROW_HEIGHT })

const measured = update(
  unmeasured,
  VirtualList.Message.ResizedContainer({
    containerWidth: 320,
    containerHeight: 90,
  }),
).model

const viewport = selector('ul#messages')
const mountedRows = all.selector('li[data-virtual-list-item-index]')
const spacers = all.selector('li[role="presentation"]')

describe('VirtualList', () => {
  test('the viewport is a labelled Mira scroll area', () => {
    scene(
      { update, view: view() },
      given(unmeasured),
      expect(viewport).toHaveClass('relative'),
      expect(viewport).toHaveClass('overflow-auto'),
      expect(viewport).toHaveClass('rounded-lg'),
      expect(viewport).toHaveClass('ring-1'),
      expect(viewport).toHaveClass('ring-foreground/10'),
      expect(viewport).toHaveClass('[scrollbar-width:thin]'),
      expect(viewport).toHaveAttr('aria-label', 'Contacts'),
      expect(viewport).toHaveAttr('role', 'list'),
      expectAll(mountedRows).toBeEmpty(),
      acknowledgeObserver,
    )
  })

  test('the consumer className lands on the viewport', () => {
    scene(
      { update, view: view({ className: 'h-96' }) },
      given(unmeasured),
      expect(viewport).toHaveClass('h-96'),
      expect(viewport).toHaveClass('rounded-lg'),
      acknowledgeObserver,
    )
  })

  test('only the rows in view are mounted', () => {
    scene(
      { update, view: view() },
      given(measured),
      expectAll(mountedRows).toHaveCount(3),
      expect(text('Contact 0')).toExist(),
      expect(text('Contact 2')).toExist(),
      expect(text('Contact 3')).toBeAbsent(),
      acknowledgeObserver,
    )
  })

  test('spacers keep the scrollbar height of the whole list', () => {
    scene(
      { update, view: view() },
      given(measured),
      expectAll(spacers).toHaveCount(2),
      expect(first(spacers)).toHaveStyle('height', '0px'),
      expect(last(spacers)).toHaveStyle('height', '210px'),
      acknowledgeObserver,
    )
  })

  test('each row reports its position in the full list', () => {
    scene(
      { update, view: view() },
      given(measured),
      expect(first(mountedRows)).toHaveAttr('aria-posinset', '1'),
      expect(first(mountedRows)).toHaveAttr('aria-setsize', '10'),
      expect(last(mountedRows)).toHaveAttr('aria-posinset', '3'),
      expect(first(mountedRows)).toHaveStyle('height', '30px'),
      acknowledgeObserver,
    )
  })

  test('a row is drawn like a small item that fills its slot', () => {
    scene(
      { update, view: view() },
      given(measured),
      expect(selector('li[data-virtual-list-item-index="0"] div')).toHaveClass(
        'group/item',
      ),
      expect(selector('li[data-virtual-list-item-index="0"] div')).toHaveClass(
        'px-3',
      ),
      expect(selector('li[data-virtual-list-item-index="0"] div')).toHaveClass(
        'h-full',
      ),
      expect(selector('li[data-virtual-list-item-index="0"] div')).toHaveClass(
        'flex-nowrap',
      ),
      expect(selector('li[data-virtual-list-item-index="0"] div')).toHaveAttr(
        'data-size',
        'sm',
      ),
      acknowledgeObserver,
    )
  })

  test("the consumer's rowClassName wins over a row default", () => {
    scene(
      { update, view: view({ rowClassName: 'px-4' }) },
      given(measured),
      expect(selector('li[data-virtual-list-item-index="0"] div')).toHaveClass(
        'px-4',
      ),
      expect(
        selector('li[data-virtual-list-item-index="0"] div'),
      ).not.toHaveClass('px-3'),
      acknowledgeObserver,
    )
  })
})
