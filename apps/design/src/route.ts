import { Schema, pipe } from 'effect'
import {
  defineRouteUnion,
  literal,
  mapTo,
  oneOf,
  parseUrlWithFallback,
  root,
  slash,
  string,
} from 'foldkit/route'

export const AppRoute = defineRouteUnion({
  Home: {},
  Showcase: {},
  Components: {},
  Component: { slug: Schema.String },
  Blocks: {},
  Block: { slug: Schema.String },
  NotFound: { path: Schema.String },
})

export type AppRoute = typeof AppRoute.Type

export const homeRouter = pipe(root, mapTo(AppRoute.Home))
export const showcaseRouter = pipe(
  literal('showcase'),
  mapTo(AppRoute.Showcase),
)
export const componentsRouter = pipe(
  literal('components'),
  mapTo(AppRoute.Components),
)
export const componentRouter = pipe(
  literal('components'),
  slash(string('slug')),
  mapTo(AppRoute.Component),
)
export const blocksRouter = pipe(literal('blocks'), mapTo(AppRoute.Blocks))
export const blockRouter = pipe(
  literal('blocks'),
  slash(string('slug')),
  mapTo(AppRoute.Block),
)

const routeParser = oneOf(
  componentRouter,
  componentsRouter,
  blockRouter,
  blocksRouter,
  showcaseRouter,
  homeRouter,
)

export const urlToAppRoute = parseUrlWithFallback(
  routeParser,
  AppRoute.NotFound,
)
