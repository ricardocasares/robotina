import { Array, Effect, HashSet, pipe } from 'effect'

import type { MessageStore, MessageStoreError } from '@robotina/whatsapp'

import { fromStored } from '../domain/chatMessage'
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
 * with text, in a person or group chat) stored since a time, in a chat of the
 * directory. They come out of the message store in one read, because in the
 * browser every query also waits for PGlite to sync its files with IndexedDB
 * (some 16 ms): reading chat by chat costs that per chat and per LID, however
 * short the range.
 */

/** Every eligible message stored since `since`, as jobs, in no particular order. */
export const jobsSince = (
  messages: MessageStore['Service'],
  directory: Directory.Directory,
  since: number,
): Effect.Effect<ReadonlyArray<Job>, MessageStoreError> =>
  messages.incomingSince(since).pipe(
    Effect.map(stored =>
      pipe(
        stored,
        Array.map(fromStored),
        Array.getSomes,
        Array.filter(
          message =>
            Directory.hasChatOf(directory, message.chatJid) &&
            isEligible(message),
        ),
        Array.map(jobOfMessage),
      ),
    ),
  )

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
