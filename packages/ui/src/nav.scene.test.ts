import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import {
  click,
  expect,
  given,
  role,
  scene,
  selector,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Icon from './icon'
import * as Nav from './nav'

const Section = Schema.Literals(['Chats', 'Contacts', 'Agent'])
type Section = typeof Section.Type

const sections: ReadonlyArray<Section> = ['Chats', 'Contacts', 'Agent']

const Message = defineMessageUnion({
  ClickedSection: { section: Section },
})
type Message = typeof Message.Type

const Model = Schema.Struct({ current: Section })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedSection: ({ section }) => ({
      model: modifyFields(model, { current: () => section }),
    }),
  })

type Options = Readonly<{
  orientation?: Nav.Orientation
  hasIcons?: boolean
  itemClassName?: string
  className?: string
}>

const view =
  ({ hasIcons = false, ...options }: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Nav.view<Message, Section>(
      {
        items: sections,
        ariaLabel: 'Sections',
        toHref: section => `#${section.toLowerCase()}`,
        isItemCurrent: section => section === model.current,
        itemToContent: section => [section],
        itemToAttributes: section => [
          h.OnClick(Message.ClickedSection({ section })),
        ],
        ...(hasIcons ? { itemToIcon: () => Icon.circleDot('') } : {}),
        ...options,
      },
      h,
    )

const landmark = role('navigation', { name: 'Sections' })
const chats = selector('a[href="#chats"]')
const contacts = selector('a[href="#contacts"]')
const agent = selector('a[href="#agent"]')

const initialModel: Model = { current: 'Chats' }

describe('Nav', () => {
  test('renders a labelled landmark with one link per item', () => {
    scene(
      { update, view: view() },
      given(initialModel),
      expect(landmark).toExist(),
      expect(chats).toHaveText('Chats'),
      expect(contacts).toHaveText('Contacts'),
      expect(agent).toHaveText('Agent'),
      expect(selector('ul')).toHaveClass('flex'),
    )
  })

  test('the horizontal links use the navigation-menu look', () => {
    scene(
      { update, view: view() },
      given(initialModel),
      expect(landmark).toHaveAttr('data-orientation', 'horizontal'),
      expect(contacts).toHaveClass('h-9'),
      expect(contacts).toHaveClass('rounded-lg'),
      expect(contacts).toHaveClass('hover:bg-muted'),
      expect(selector('ul')).not.toHaveClass('flex-col'),
    )
  })

  test('the vertical links use the sidebar menu look', () => {
    scene(
      { update, view: view({ orientation: 'vertical' }) },
      given(initialModel),
      expect(landmark).toHaveAttr('data-orientation', 'vertical'),
      expect(contacts).toHaveClass('h-8'),
      expect(contacts).toHaveClass('w-full'),
      expect(contacts).toHaveClass('hover:bg-sidebar-accent'),
      expect(selector('ul')).toHaveClass('flex-col'),
    )
  })

  test('only the current link carries the current hooks', () => {
    scene(
      { update, view: view() },
      given(initialModel),
      expect(chats).toHaveAttr('aria-current', 'page'),
      expect(chats).toHaveAttr('data-current', ''),
      expect(chats).toHaveClass('data-current:bg-muted/50'),
      expect(contacts).not.toHaveAttr('aria-current'),
      expect(contacts).not.toHaveAttr('data-current'),
      expect(agent).not.toHaveAttr('aria-current'),
    )
  })

  test('the vertical current link is emphasised', () => {
    scene(
      { update, view: view({ orientation: 'vertical' }) },
      given(initialModel),
      expect(chats).toHaveClass('data-current:bg-sidebar-accent'),
      expect(chats).toHaveClass('data-current:font-medium'),
      expect(chats).toHaveAttr('data-current', ''),
    )
  })

  test('following a link moves the current hooks to it', () => {
    scene(
      { update, view: view() },
      given(initialModel),
      click(contacts),
      expect(contacts).toHaveAttr('aria-current', 'page'),
      expect(chats).not.toHaveAttr('aria-current'),
      expect(chats).not.toHaveAttr('data-current'),
    )
  })

  test('an icon renders before the label, and none without the slot', () => {
    scene(
      { update, view: view({ hasIcons: true }) },
      given(initialModel),
      expect(within(chats, selector('svg'))).toExist(),
    )
    scene(
      { update, view: view() },
      given(initialModel),
      expect(within(chats, selector('svg'))).not.toExist(),
    )
  })

  test("the consumer's classNames win over the defaults", () => {
    scene(
      {
        update,
        view: view({
          orientation: 'vertical',
          itemClassName: 'h-10',
          className: 'max-w-48',
        }),
      },
      given(initialModel),
      expect(chats).toHaveClass('h-10'),
      expect(chats).not.toHaveClass('h-8'),
      expect(landmark).toHaveClass('max-w-48'),
    )
  })
})
