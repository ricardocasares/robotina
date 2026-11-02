import { Match, Option, Schema, String, pipe } from 'effect'

import type { Chat } from './chat'

/**
 * The chips above the chat list and what each one keeps. `All`, `Unread` and
 * `Groups` show the inbox; `Archived` shows what the inbox hides.
 */

export const ChatFilter = Schema.Literals([
  'All',
  'Unread',
  'Groups',
  'Archived',
])
export type ChatFilter = typeof ChatFilter.Type

export const CHAT_FILTERS: ReadonlyArray<ChatFilter> = ChatFilter.literals

export const label = (filter: ChatFilter): string => filter

export const matches = (filter: ChatFilter, chat: Chat): boolean =>
  Match.value(filter).pipe(
    Match.withReturnType<boolean>(),
    Match.when('All', () => !chat.isArchived),
    Match.when('Unread', () => !chat.isArchived && chat.unreadCount > 0),
    Match.when('Groups', () => !chat.isArchived && chat.kind === 'Group'),
    Match.when('Archived', () => chat.isArchived),
    Match.exhaustive,
  )

const includesNeedle = (needle: string, haystack: string): boolean =>
  pipe(haystack, String.toLowerCase, String.includes(needle))

/** A trimmed, case-insensitive substring match over the name and the preview; an empty query matches everything. */
export const matchesQuery = (
  query: string,
  name: string,
  maybePreview: Option.Option<string>,
): boolean => {
  const needle = pipe(query, String.trim, String.toLowerCase)

  return (
    String.isEmpty(needle) ||
    includesNeedle(needle, name) ||
    Option.match(maybePreview, {
      onNone: () => false,
      onSome: preview => includesNeedle(needle, preview),
    })
  )
}
