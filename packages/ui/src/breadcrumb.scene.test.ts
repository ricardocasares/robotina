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
  text,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Breadcrumb from './breadcrumb'

const Message = defineMessageUnion({
  ClickedExpandTrail: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ isExpanded: Schema.Boolean })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedExpandTrail: () => ({
      model: modifyFields(model, { isExpanded: () => true }),
    }),
  })

const trail =
  (separatorChildren?: ReadonlyArray<string>) =>
  (model: Model, h: HtmlBuilder<Message>) => {
    const separatorConfig: Breadcrumb.SeparatorConfig =
      separatorChildren === undefined ? {} : { children: separatorChildren }

    return Breadcrumb.view(
      {
        className: 'px-4',
        children: [
          Breadcrumb.list(
            {
              children: [
                Breadcrumb.item(
                  {
                    children: [
                      Breadcrumb.link(
                        { href: '/chats', children: ['Chats'] },
                        h,
                      ),
                    ],
                  },
                  h,
                ),
                Breadcrumb.separator(separatorConfig, h),
                Breadcrumb.item(
                  {
                    children: model.isExpanded
                      ? [
                          Breadcrumb.link(
                            { href: '/chats/work', children: ['Work'] },
                            h,
                          ),
                        ]
                      : [
                          h.button(
                            [h.OnClick(Message.ClickedExpandTrail())],
                            [Breadcrumb.ellipsis({}, h)],
                          ),
                        ],
                  },
                  h,
                ),
                Breadcrumb.separator(separatorConfig, h),
                Breadcrumb.item(
                  {
                    children: [Breadcrumb.page({ children: ['Ana Souza'] }, h)],
                  },
                  h,
                ),
              ],
            },
            h,
          ),
        ],
      },
      h,
    )
  }

const landmark = role('navigation', { name: 'breadcrumb' })
const chats = role('link', { name: 'Chats' })
const current = selector('[data-slot="breadcrumb-page"]')
const firstSeparator = selector('[data-slot="breadcrumb-separator"]')
const separatorIcon = selector('[data-slot="breadcrumb-separator"] svg')
const ellipsis = selector('[data-slot="breadcrumb-ellipsis"]')

const initialModel: Model = { isExpanded: false }

describe('Breadcrumb', () => {
  test('renders the breadcrumb landmark and its list', () => {
    scene(
      { update, view: trail() },
      given(initialModel),
      expect(landmark).toExist(),
      expect(landmark).toHaveClass('px-4'),
      expect(selector('ol')).toHaveClass('flex'),
      expect(selector('ol')).toHaveClass('gap-1.5'),
      expect(selector('ol')).toHaveClass('text-muted-foreground'),
      expect(selector('li[data-slot="breadcrumb-item"]')).toHaveClass(
        'inline-flex',
      ),
    )
  })

  test('a link points at its href and darkens on hover', () => {
    scene(
      { update, view: trail() },
      given(initialModel),
      expect(chats).toHaveAttr('href', '/chats'),
      expect(chats).toHaveClass('hover:text-foreground'),
      expect(chats).toHaveText('Chats'),
    )
  })

  test('the current page is announced and is not a link target', () => {
    scene(
      { update, view: trail() },
      given(initialModel),
      expect(current).toHaveAttr('aria-current', 'page'),
      expect(current).toHaveAttr('role', 'link'),
      expect(current).toHaveAttr('aria-disabled', 'true'),
      expect(current).toHaveClass('text-foreground'),
      expect(current).not.toHaveAttr('href'),
    )
  })

  test('a separator is hidden from assistive technology and shows a chevron', () => {
    scene(
      { update, view: trail() },
      given(initialModel),
      expect(firstSeparator).toHaveAttr('role', 'presentation'),
      expect(firstSeparator).toHaveAttr('aria-hidden', 'true'),
      expect(separatorIcon).toExist(),
    )
  })

  test('a separator takes its own children in place of the chevron', () => {
    scene(
      { update, view: trail(['/']) },
      given(initialModel),
      expect(firstSeparator).toHaveText('/'),
      expect(separatorIcon).not.toExist(),
    )
  })

  test('the ellipsis stands in for the collapsed items until expanded', () => {
    scene(
      { update, view: trail() },
      given(initialModel),
      expect(ellipsis).toHaveClass('size-4'),
      expect(ellipsis).toHaveAttr('aria-hidden', 'true'),
      expect(text('More')).toExist(),
      click(selector('button')),
      expect(role('link', { name: 'Work' })).toHaveAttr('href', '/chats/work'),
      expect(ellipsis).not.toExist(),
    )
  })
})
