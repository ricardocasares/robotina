import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { expect, given, role, scene, selector } from 'foldkit/scene'
import { describe, test } from 'vitest'

import { Icon } from '@robotina/ui'

import * as EmptyState from './emptyState'

const Message = defineMessageUnion({ ClickedAction: {} })
type Message = typeof Message.Type

const Model = Schema.Struct({})
type Model = typeof Model.Type

const update = (model: Model): Update.Return<Model, Message> => ({ model })

const viewOf =
  (config: Partial<EmptyState.Config> = {}) =>
  (_model: Model, h: HtmlBuilder<Message>) =>
    EmptyState.view(
      { icon: Icon.search(''), title: 'Nothing here', ...config },
      h,
    )

const root = selector('[data-slot="empty"]')
const title = selector('[data-slot="empty-title"]')
const media = selector('[data-slot="empty-icon"]')
const content = selector('[data-slot="empty-content"]')

describe('EmptyState', () => {
  test('is an icon and a title, and nothing else without actions', () => {
    scene(
      { update, view: viewOf() },
      given({}),
      expect(title).toHaveText('Nothing here'),
      expect(media).toHaveAttr('data-variant', 'icon'),
      expect(content).toBeAbsent(),
      expect(selector('[data-slot="empty-description"]')).toBeAbsent(),
    )
  })

  test('takes a class for the root', () => {
    scene(
      { update, view: viewOf({ className: 'border' }) },
      given({}),
      expect(root).toHaveClass('border'),
    )
  })

  test('holds its actions in the content', () => {
    scene(
      {
        update,
        view: (model: Model, h: HtmlBuilder<Message>) =>
          viewOf({
            actions: [
              EmptyState.link({ href: '/classifiers/new', label: 'Define' }, h),
            ],
          })(model, h),
      },
      given({}),
      expect(content).toExist(),
      expect(role('link', { name: 'Define' })).toHaveAttr(
        'href',
        '/classifiers/new',
      ),
    )
  })

  test('draws a link as a button of the empty-state action size', () => {
    scene(
      {
        update,
        view: (model: Model, h: HtmlBuilder<Message>) =>
          viewOf({
            actions: [
              EmptyState.link(
                { href: '/a', label: 'Primary', icon: Icon.plus('') },
                h,
              ),
              EmptyState.link(
                { href: '/b', label: 'Secondary', variant: 'outline' },
                h,
              ),
            ],
          })(model, h),
      },
      given({}),
      expect(role('link', { name: 'Primary' })).toHaveClass('h-6'),
      expect(role('link', { name: 'Primary' })).toHaveClass('bg-primary'),
      expect(role('link', { name: 'Secondary' })).toHaveClass('h-6'),
      expect(role('link', { name: 'Secondary' })).toHaveClass('border-border'),
    )
  })
})
