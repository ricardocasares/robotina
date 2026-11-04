import { Array, Effect, Option, String, pipe } from 'effect'

import type { MessageMatch, MessageStore } from '@robotina/whatsapp'

import type { ClassificationStoreService } from '../classification/store'
import { decode as decodeChatJid } from '../domain/chatJid'
import { fromStored } from '../domain/chatMessage'
import type * as Directory from '../domain/directory'
import * as MessageSearch from '../domain/messageSearch'

/**
 * Runs a search over the stores. Each one finds what it can read in one query
 * (the messages holding the words, the messages that got an answer) with no
 * more than what names them; the matches are worked out here against the
 * directory, and only the page to show is read in full.
 */

const candidateOfMatch = ({
  key,
  timestamp,
}: MessageMatch): Option.Option<MessageSearch.Candidate> =>
  Option.map(decodeChatJid(key.remoteJid), chatJid =>
    MessageSearch.candidateOf(chatJid, key, timestamp),
  )

/** The newest `limit` messages that match, and how many do in all. */
export const search = Effect.fn('MessageSearch.search')(function* (
  messages: MessageStore['Service'],
  classification: ClassificationStoreService,
  directory: Directory.Directory,
  criteria: MessageSearch.Criteria,
  limit: number,
) {
  const wordMatches = String.isEmpty(criteria.needle)
    ? []
    : yield* messages.search(criteria.needle)
  const answers = yield* Effect.forEach(criteria.filters, filter =>
    classification.answering(filter.classifierId, filter.answer),
  )
  const selected = MessageSearch.select(
    directory,
    criteria,
    pipe(wordMatches, Array.map(candidateOfMatch), Array.getSomes),
    answers,
  )
  const page = Array.take(selected, limit)
  const stored = yield* messages.getMany(Array.map(page, MessageSearch.keyOf))
  const verdicts = Array.isReadonlyArrayEmpty(criteria.filters)
    ? []
    : yield* classification.verdictsOf(
        Array.map(page, candidate => candidate.messageId),
      )

  return {
    hits: MessageSearch.hitsOf(
      page,
      pipe(stored, Array.map(fromStored), Array.getSomes),
      verdicts,
    ),
    total: selected.length,
  }
})
