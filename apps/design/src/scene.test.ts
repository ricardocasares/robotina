import { Option } from 'effect'
import { expect, given, role, scene, text } from 'foldkit/scene'
import { describe, expect as expectValue, test } from 'vitest'

import { Menu } from '@robotina/ui'

import { Model } from './model'
import { AppRoute } from './route'
import { enterRoute, update } from './update'
import { view } from './view'

const homeModel = Model.make({
  route: AppRoute.Home(),
  theme: { preference: 'System', systemTheme: 'Light' },
  themeMenu: Menu.init({ id: 'theme-menu', isAnimated: true }),
  maybeShowcase: Option.none(),
  maybeComponent: Option.none(),
  maybeBlocks: Option.none(),
})

describe('routes', () => {
  test('the home page introduces the system', () => {
    scene(
      { update, view },
      given(homeModel),
      expect(role('heading', { name: 'The Robotina design system' })).toExist(),
      expect(role('navigation', { name: 'Main' })).toExist(),
      expect(role('button', { name: 'Theme' })).toExist(),
    )
  })

  test('a component route renders its page beside the sidebar', () => {
    scene(
      { update, view },
      given(enterRoute(homeModel, AppRoute.Component({ slug: 'button' }))),
      expect(role('navigation', { name: 'Components' })).toExist(),
      expect(role('heading', { name: 'Button' })).toExist(),
      expect(text('Demo source')).toExist(),
    )
  })

  test('an unknown component slug shows the not-found page', () => {
    scene(
      { update, view },
      given(enterRoute(homeModel, AppRoute.Component({ slug: 'nope' }))),
      expect(role('heading', { name: 'Page not found' })).toExist(),
    )
  })

  test('the showcase and blocks routes get their Models on entry', () => {
    const showcase = enterRoute(homeModel, AppRoute.Showcase())
    const blocks = enterRoute(homeModel, AppRoute.Blocks())

    expectValue(Option.isSome(showcase.maybeShowcase)).toBe(true)
    expectValue(Option.isSome(blocks.maybeBlocks)).toBe(true)
    expectValue(showcase.route._tag).toBe('Showcase')
    expectValue(blocks.route._tag).toBe('Blocks')
  })
})
