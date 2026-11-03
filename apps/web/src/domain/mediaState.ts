import { Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

/**
 * Where the media of one message stands in the open thread. `Ready` holds
 * the object URL the browser shows it from. `NotDownloaded` is media the
 * thread downloads only when the reader asks (a video this browser does not
 * hold yet). `AwaitingConnection` is media this browser does not hold yet
 * while the connection is down; it is asked for again once the session
 * connects.
 */

export const MediaState = defineTaggedUnion({
  Loading: {},
  Ready: { url: Schema.String },
  NotDownloaded: {},
  AwaitingConnection: {},
  Failed: { reason: Schema.String },
})
export type MediaState = typeof MediaState.Type

export const maybeUrl = (state: MediaState): Option.Option<string> =>
  MediaState.matchOrElse<Option.Option<string>>(
    state,
    { Ready: ({ url }) => Option.some(url) },
    () => Option.none(),
  )

export const isNotDownloaded = (state: MediaState): boolean =>
  MediaState.matchOrElse<boolean>(
    state,
    { NotDownloaded: () => true },
    () => false,
  )

export const isAwaitingConnection = (state: MediaState): boolean =>
  MediaState.matchOrElse<boolean>(
    state,
    { AwaitingConnection: () => true },
    () => false,
  )

export const isLoading = (state: MediaState): boolean =>
  MediaState.matchOrElse<boolean>(state, { Loading: () => true }, () => false)

export const isFailed = (state: MediaState): boolean =>
  MediaState.matchOrElse<boolean>(state, { Failed: () => true }, () => false)
