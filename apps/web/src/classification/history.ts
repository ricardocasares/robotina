import { Array, Effect, HashSet, Option, Record, pipe } from 'effect'

import type { MessageStore, MessageStoreError } from '@robotina/whatsapp'

import type { ChatJid, ChatKind } from '../domain/chatJid'
import { type ChatMessage, fromStored } from '../domain/chatMessage'
import { isEligible } from '../domain/classificationInput'
import * as ClassificationRun from '../domain/classificationRun'
import type { Classifier } from '../domain/classifier'
import * as Directory from '../domain/directory'
import {
  type ClassificationStoreError,
  type ClassificationStoreService,
  type Job,
  jobKeyOf,
  jobOfMessage,
} from './store'

/**
 * The messages a run over history scores: every eligible message (incoming,
 * with text, in a person or group chat) stored since a time, paged out of
 * the message store chat by chat, newest first, until a page reaches back
 * past the time. A phone-number chat's messages may also be filed under its
 * LIDs, so each alias is paged too.
 */

/** Messages read per page of a chat. */
export const PAGE_SIZE = 200

const RUN_KINDS: ReadonlyArray<ChatKind> = ['Person', 'Group']

const pageOf = (
  messages: MessageStore['Service'],
  jid: ChatJid,
  maybeBefore: Option.Option<number>,
): Effect.Effect<ReadonlyArray<ChatMessage>, MessageStoreError> =>
  messages
    .list(jid, {
      limit: PAGE_SIZE,
      ...Option.match(maybeBefore, {
        onNone: () => ({}),
        onSome: before => ({ before }),
      }),
    })
    .pipe(Effect.map(stored => Array.getSomes(Array.map(stored, fromStored))))

/** The eligible messages of one address since `since`, as jobs, newest first. */
const jobsOfJid = (
  messages: MessageStore['Service'],
  jid: ChatJid,
  since: number,
): Effect.Effect<ReadonlyArray<Job>, MessageStoreError> => {
  const page = (
    maybeBefore: Option.Option<number>,
    collected: ReadonlyArray<Job>,
  ): Effect.Effect<ReadonlyArray<Job>, MessageStoreError> =>
    pageOf(messages, jid, maybeBefore).pipe(
      Effect.flatMap(decoded => {
        const inRange = Array.filter(
          decoded,
          message => message.timestamp >= since,
        )
        const next = Array.appendAll(
          collected,
          pipe(inRange, Array.filter(isEligible), Array.map(jobOfMessage)),
        )
        const isLastPage =
          decoded.length < PAGE_SIZE || inRange.length < decoded.length

        return isLastPage
          ? Effect.succeed(next)
          : page(
              Option.map(Array.last(decoded), last => last.timestamp),
              next,
            )
      }),
    )

  return page(Option.none(), [])
}

/** The addresses a run reads: every person or group chat of the directory, each with its aliases. */
const jidsOf = (directory: Directory.Directory): ReadonlyArray<ChatJid> =>
  pipe(
    Record.values(directory.chats),
    Array.filter(chat => Array.contains(RUN_KINDS, chat.kind)),
    Array.flatMap(chat =>
      Array.prepend(Directory.aliasesOf(directory, chat.jid), chat.jid),
    ),
    Array.dedupe,
  )

/** Every eligible message stored since `since`, as jobs, in no particular order. */
export const jobsSince = (
  messages: MessageStore['Service'],
  directory: Directory.Directory,
  since: number,
): Effect.Effect<ReadonlyArray<Job>, MessageStoreError> =>
  Effect.forEach(jidsOf(directory), jid =>
    jobsOfJid(messages, jid, since),
  ).pipe(Effect.map(Array.flatten))

/** How each classifier answered the messages since `since`, at its current version. */
export const answersSince = (
  store: ClassificationStoreService,
  classifiers: ReadonlyArray<Classifier>,
  since: number,
): Effect.Effect<
  ReadonlyArray<ClassificationRun.Answers>,
  ClassificationStoreError
> =>
  Effect.forEach(classifiers, classifier =>
    store.labelCounts(classifier.id, classifier.version, since).pipe(
      Effect.map(counts => ({
        classifierId: classifier.id,
        buckets: ClassificationRun.distribution(counts, classifier.kind),
      })),
    ),
  )

/**
 * The jobs that at least one classifier has not scored: a job drops out only
 * when every set of scored keys (one per enabled classifier, `jobKeyOf` the
 * messages it holds a verdict for) has it. With no sets there is no
 * classifier to answer, so nothing is left to do.
 */
export const unansweredBy = (
  jobs: ReadonlyArray<Job>,
  scoredKeySets: ReadonlyArray<HashSet.HashSet<string>>,
): ReadonlyArray<Job> =>
  Array.isReadonlyArrayEmpty(scoredKeySets)
    ? []
    : Array.filter(
        jobs,
        job =>
          !Array.every(scoredKeySets, scored =>
            HashSet.has(scored, jobKeyOf(job)),
          ),
      )
