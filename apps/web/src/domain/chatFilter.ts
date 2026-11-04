import { Match, Schema, String, pipe } from 'effect'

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

/** What a query looks for: trimmed and in lower case, `''` for none. */
export const needleOf = (query: string): string =>
  pipe(query, String.trim, String.toLowerCase)

/** Whether a name holds a needle, whatever its case; the empty needle is in every name. */
export const nameHolds = (needle: string, name: string): boolean =>
  pipe(name, String.toLowerCase, String.includes(needle))
