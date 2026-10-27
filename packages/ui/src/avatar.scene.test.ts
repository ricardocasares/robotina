import { Option, Schema } from 'effect'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { expect, given, role, scene, selector } from 'foldkit/scene'
import { describe, test } from 'vitest'

import * as Avatar from './avatar'

const Message = defineMessageUnion({
  ClickedAvatar: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({})
type Model = typeof Model.Type

const update = (model: Model, _message: Message) => ({ model })

type Options = Readonly<{
  maybeSrc?: Option.Option<string>
  size?: Avatar.Size
  className?: string
}>

const avatar = (options: Options, h: HtmlBuilder<Message>) =>
  Avatar.view(
    {
      alt: 'Ada Lovelace',
      maybeSrc: Option.none(),
      fallback: ['AL'],
      ...options,
    },
    h,
  )

const view =
  (options: Options = {}) =>
  (_model: Model, h: HtmlBuilder<Message>) =>
    avatar(options, h)

const groupView =
  (maybeOverflowCount: Option.Option<number>) =>
  (_model: Model, h: HtmlBuilder<Message>) =>
    Avatar.group(
      {
        maybeOverflowCount,
        children: [
          avatar({ size: 'sm' }, h),
          avatar({ size: 'sm', maybeSrc: Option.some('/ada.png') }, h),
        ],
      },
      h,
    )

const root = selector('[data-slot="avatar"]')
const initial: Model = {}

describe('Avatar', () => {
  test('without a source it renders the labelled fallback', () => {
    scene(
      { update, view: view() },
      given(initial),
      expect(root).toHaveClass('size-8'),
      expect(root).toHaveClass('rounded-full'),
      expect(root).toHaveClass('select-none'),
      expect(root).toHaveAttr('data-size', 'default'),
      expect(role('img', { name: 'Ada Lovelace' })).toHaveText('AL'),
      expect(role('img', { name: 'Ada Lovelace' })).toHaveClass('bg-muted'),
      expect(selector('img')).toBeAbsent(),
    )
  })

  test('with a source it renders the image and no fallback', () => {
    scene(
      { update, view: view({ maybeSrc: Option.some('/ada.png') }) },
      given(initial),
      expect(selector('img')).toHaveAttr('src', '/ada.png'),
      expect(selector('img')).toHaveAttr('alt', 'Ada Lovelace'),
      expect(selector('img')).toHaveClass('aspect-square'),
      expect(selector('[data-slot="avatar-fallback"]')).toBeAbsent(),
    )
  })

  test('the size sets the hook the root styles', () => {
    scene(
      { update, view: view({ size: 'lg' }) },
      given(initial),
      expect(root).toHaveAttr('data-size', 'lg'),
      expect(root).toHaveClass('data-[size=lg]:size-10'),
    )

    scene(
      { update, view: view({ size: 'sm' }) },
      given(initial),
      expect(root).toHaveAttr('data-size', 'sm'),
      expect(root).toHaveClass('data-[size=sm]:size-6'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'size-12' }) },
      given(initial),
      expect(root).toHaveClass('size-12'),
      expect(root).not.toHaveClass('size-8'),
    )
  })

  test('a group overlaps its avatars with a ring between them', () => {
    scene(
      { update, view: groupView(Option.none()) },
      given(initial),
      expect(selector('[data-slot="avatar-group"]')).toHaveClass('-space-x-2'),
      expect(selector('[data-slot="avatar-group"]')).toHaveClass(
        '*:data-[slot=avatar]:ring-background',
      ),
      expect(selector('[data-slot="avatar-group-count"]')).toBeAbsent(),
    )
  })

  test('a group shows the overflow count when it has one', () => {
    scene(
      { update, view: groupView(Option.some(5)) },
      given(initial),
      expect(selector('[data-slot="avatar-group-count"]')).toHaveText('+5'),
      expect(selector('[data-slot="avatar-group-count"]')).toHaveClass(
        'bg-muted',
      ),
    )
  })
})
