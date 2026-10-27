import { Effect, Match, Option, Schema } from 'effect'
import { Command, Update } from 'foldkit'
import { UrlRequest, load, pushUrl } from 'foldkit/navigation'
import { modifyFields } from 'foldkit/struct'
import { toString as urlToString } from 'foldkit/url'

import { Theme } from '@whatsabi/ui'

import { Message } from './message'
import type { Model } from './model'
import * as Blocks from './page/block/registry'
import * as ComponentPage from './page/component/registry'
import * as Showcase from './page/showcase/registry'
import { type AppRoute, urlToAppRoute } from './route'
import { ThemeMenu } from './themeMenu'

// COMMAND

const NavigateInternal = Command.define('NavigateInternal', {
  args: { url: Schema.String },
  messages: [Message.CompletedNavigateInternal],
  execute: ({ url }) =>
    pushUrl(url).pipe(Effect.as(Message.CompletedNavigateInternal())),
})

const LoadExternal = Command.define('LoadExternal', {
  args: { href: Schema.String },
  messages: [Message.CompletedLoadExternal],
  execute: ({ href }) =>
    load(href).pipe(Effect.as(Message.CompletedLoadExternal())),
})

// ROUTE

/** Sets the route and makes sure the page it shows has a Model. A page keeps
 *  its state across visits; a component page starts fresh for a new slug. */
export const enterRoute = (model: Model, route: AppRoute): Model =>
  Match.value(route).pipe(
    Match.tag('Showcase', () =>
      modifyFields(model, {
        route: () => route,
        maybeShowcase: maybeShowcase =>
          Option.match(maybeShowcase, {
            onNone: () => Option.some(Showcase.init()),
            onSome: Option.some,
          }),
      }),
    ),
    Match.tag('Component', ({ slug }) =>
      modifyFields(model, {
        route: () => route,
        maybeComponent: maybeComponent =>
          Option.match(
            Option.filter(maybeComponent, page => page.slug === slug),
            {
              onNone: () => ComponentPage.init(slug),
              onSome: Option.some,
            },
          ),
      }),
    ),
    Match.tag('Blocks', 'Block', () =>
      modifyFields(model, {
        route: () => route,
        maybeBlocks: maybeBlocks =>
          Option.match(maybeBlocks, {
            onNone: () => Option.some(Blocks.init()),
            onSome: Option.some,
          }),
      }),
    ),
    Match.orElse(() => modifyFields(model, { route: () => route })),
  )

// FOLDS

const foldTheme = Update.foldChild({
  update: Theme.update,
  read: (model: Model) => Option.some(model.theme),
  write: (model, nextTheme) => modifyFields(model, { theme: () => nextTheme }),
  toParentMessage: message => Message.GotThemeMessage({ message }),
})

const foldThemeSelection = Update.foldChild({
  update: Theme.selectPreference,
  read: (model: Model) => Option.some(model.theme),
  write: (model, nextTheme) => modifyFields(model, { theme: () => nextTheme }),
  toParentMessage: message => Message.GotThemeMessage({ message }),
})

const foldThemeMenu = Update.foldChild({
  update: ThemeMenu.update,
  read: (model: Model) => Option.some(model.themeMenu),
  write: (model, nextThemeMenu) =>
    modifyFields(model, { themeMenu: () => nextThemeMenu }),
  toParentMessage: message => Message.GotThemeMenuMessage({ message }),
  foldOutMessage:
    ({ value }) =>
    stepModel =>
      foldThemeSelection(stepModel, value),
})

const foldShowcase = Update.foldChild({
  update: Showcase.update,
  read: (model: Model) => model.maybeShowcase,
  write: (model, nextShowcase) =>
    modifyFields(model, { maybeShowcase: () => Option.some(nextShowcase) }),
  toParentMessage: message => Message.GotShowcaseMessage({ message }),
})

const foldComponent = Update.foldChild({
  update: ComponentPage.update,
  read: (model: Model) => model.maybeComponent,
  write: (model, nextComponent) =>
    modifyFields(model, { maybeComponent: () => Option.some(nextComponent) }),
  toParentMessage: message => Message.GotComponentMessage({ message }),
})

const foldBlocks = Update.foldChild({
  update: Blocks.update,
  read: (model: Model) => model.maybeBlocks,
  write: (model, nextBlocks) =>
    modifyFields(model, { maybeBlocks: () => Option.some(nextBlocks) }),
  toParentMessage: message => Message.GotBlocksMessage({ message }),
})

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedLink: ({ request }) =>
      UrlRequest.match<UpdateReturn>(request, {
        Internal: ({ url }) => ({
          model,
          commands: [NavigateInternal({ url: urlToString(url) })],
        }),
        External: ({ href }) => ({
          model,
          commands: [LoadExternal({ href })],
        }),
      }),

    ChangedUrl: ({ url }) => ({
      model: enterRoute(model, urlToAppRoute(url)),
    }),

    CompletedNavigateInternal: () => ({ model }),

    CompletedLoadExternal: () => ({ model }),

    GotThemeMessage: ({ message }) => foldTheme(model, message),

    GotThemeMenuMessage: ({ message }) => foldThemeMenu(model, message),

    GotShowcaseMessage: ({ message }) => foldShowcase(model, message),

    GotComponentMessage: ({ message }) => foldComponent(model, message),

    GotBlocksMessage: ({ message }) => foldBlocks(model, message),
  })
