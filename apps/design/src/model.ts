import { Schema } from 'effect'

import { Menu, Theme } from '@whatsabi/ui'

import * as Blocks from './page/block/registry'
import * as ComponentPage from './page/component/registry'
import * as Showcase from './page/showcase/registry'
import { AppRoute } from './route'

export const Model = Schema.Struct({
  route: AppRoute,
  theme: Theme.Model,
  themeMenu: Menu.Model,
  maybeShowcase: Schema.Option(Showcase.Model),
  maybeComponent: Schema.Option(ComponentPage.Model),
  maybeBlocks: Schema.Option(Blocks.Model),
})

export type Model = typeof Model.Type
