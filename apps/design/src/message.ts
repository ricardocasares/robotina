import { defineMessageUnion } from 'foldkit/message'
import { UrlRequest } from 'foldkit/navigation'
import { Url } from 'foldkit/url'

import { Menu, Theme } from '@whatsabi/ui'

import * as Blocks from './page/block/registry'
import * as ComponentPage from './page/component/registry'
import * as Showcase from './page/showcase/registry'

export const Message = defineMessageUnion({
  ClickedLink: { request: UrlRequest },
  ChangedUrl: { url: Url },
  CompletedNavigateInternal: {},
  CompletedLoadExternal: {},
  GotThemeMessage: { message: Theme.Message },
  GotThemeMenuMessage: { message: Menu.Message },
  GotShowcaseMessage: { message: Showcase.Message },
  GotComponentMessage: { message: ComponentPage.Message },
  GotBlocksMessage: { message: Blocks.Message },
})

export type Message = typeof Message.Type
