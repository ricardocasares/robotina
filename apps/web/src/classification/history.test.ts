import { Array, Context, Effect, HashSet, Layer, Option, Record } from 'effect'
import { describe, expect, it } from 'vitest'

import { MessageStore } from '@robotina/whatsapp'
import type { MessageKey, StoredMessage } from '@robotina/whatsapp'

import { fresh } from '../domain/chat'
import { type ChatJid, decode } from '../domain/chatJid'
import { fromStored, idOf } from '../domain/chatMessage'
import * as Directory from '../domain/directory'
import { jobsSince, unansweredBy } from './history'
import { type Job, jobKeyOf, jobOfMessage } from './store'

const ANN: ChatJid = Option.getOrThrow(decode('5491112345678@s.whatsapp.net'))
const ANN_LID: ChatJid = Option.getOrThrow(decode('123456789@lid'))
const TEAM: ChatJid = Option.getOrThrow(decode('120363000000000000@g.us'))
const NEWS: ChatJid = Option.getOrThrow(decode('120363000000000001@newsletter'))

const keyOf = (jid: ChatJid, id: string, fromMe = false): MessageKey => ({
  remoteJid: jid,
  fromMe,
  id,
})

/** A stored text message: the protobuf of `conversation: text`. */
const textBytes = (text: string): Uint8Array => {
  const utf8 = new TextEncoder().encode(text)
  return new Uint8Array([0x0a, utf8.length, ...utf8])
}

const stored = (
  jid: ChatJid,
  id: string,
  timestamp: number,
  fromMe = false,
): StoredMessage => ({
  key: keyOf(jid, id, fromMe),
  timestamp,
  status: 4,
  ...(fromMe ? {} : { pushName: 'Ann' }),
  message: textBytes(`mensaje ${id}`),
})

const directoryOf = (
  jids: ReadonlyArray<ChatJid>,
  lidToPn: Readonly<Record<string, ChatJid>> = {},
): Directory.Directory => ({
  ...Directory.empty(),
  chats: Record.fromEntries(
    Array.map(jids, jid => [
      jid,
      fresh(jid, Option.getOrThrow(fromStored(stored(jid, 'seed', 1)))),
    ]),
  ),
  lidToPn,
})

const withMessages = <A, E>(
  effect: (messages: MessageStore['Service']) => Effect.Effect<A, E>,
): Promise<A> =>
  Effect.runPromise(
    Effect.scoped(
      Layer.build(MessageStore.layerMemory).pipe(
        Effect.flatMap(context => effect(Context.get(context, MessageStore))),
      ),
    ),
  )

const idsOf = (jobs: ReadonlyArray<{ messageId: string }>) =>
  Array.sort(
    Array.map(jobs, job => job.messageId),
    (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0),
  )

describe('jobsSince', () => {
  it('takes the incoming messages with text since the time, from person and group chats only', () =>
    withMessages(messages =>
      Effect.gen(function* () {
        yield* messages.upsert([
          stored(ANN, 'old', 50),
          stored(ANN, 'a', 100),
          stored(ANN, 'mine', 110, true),
          stored(ANN, 'b', 120),
          stored(TEAM, 'g', 130),
          stored(NEWS, 'n', 140),
        ])

        const jobs = yield* jobsSince(
          messages,
          directoryOf([ANN, TEAM, NEWS]),
          100,
        )

        expect(idsOf(jobs)).toEqual([
          idOf(keyOf(ANN, 'a')),
          idOf(keyOf(ANN, 'b')),
          idOf(keyOf(TEAM, 'g')),
        ])
        expect(jobs[0]).toMatchObject({ attempts: 0 })
      }),
    ))

  it('reads the aliases a phone-number chat is also filed under', () =>
    withMessages(messages =>
      Effect.gen(function* () {
        yield* messages.upsert([
          stored(ANN, 'a', 100),
          stored(ANN_LID, 'l', 110),
        ])

        const jobs = yield* jobsSince(
          messages,
          directoryOf([ANN], { [ANN_LID]: ANN }),
          0,
        )

        expect(idsOf(jobs)).toEqual([
          idOf(keyOf(ANN, 'a')),
          idOf(keyOf(ANN_LID, 'l')),
        ])
      }),
    ))

  it('reads the whole range of a long chat, the messages sharing a second included', () =>
    withMessages(messages =>
      Effect.gen(function* () {
        const count = 450
        yield* messages.upsert(
          Array.makeBy(count, index =>
            stored(ANN, `m${index}`, 1_000 + Math.floor(index / 3)),
          ),
        )

        const everything = yield* jobsSince(messages, directoryOf([ANN]), 0)
        const recent = yield* jobsSince(
          messages,
          directoryOf([ANN]),
          1_000 + 148,
        )

        expect(everything).toHaveLength(count)
        expect(recent).toHaveLength(6)
      }),
    ))

  it('keeps a chat filed under a LID whose phone number has no chat of its own', () =>
    withMessages(messages =>
      Effect.gen(function* () {
        yield* messages.upsert([stored(ANN_LID, 'l', 110)])

        const jobs = yield* jobsSince(
          messages,
          directoryOf([ANN_LID], { [ANN_LID]: ANN }),
          0,
        )

        expect(idsOf(jobs)).toEqual([idOf(keyOf(ANN_LID, 'l'))])
      }),
    ))

  it('leaves out a chat the directory does not hold', () =>
    withMessages(messages =>
      Effect.gen(function* () {
        yield* messages.upsert([stored(ANN, 'a', 100), stored(TEAM, 'g', 110)])

        const jobs = yield* jobsSince(messages, directoryOf([TEAM]), 0)

        expect(idsOf(jobs)).toEqual([idOf(keyOf(TEAM, 'g'))])
      }),
    ))

  it('finds nothing in an empty store or an empty directory', () =>
    withMessages(messages =>
      Effect.gen(function* () {
        expect(yield* jobsSince(messages, directoryOf([ANN]), 0)).toEqual([])
        yield* messages.upsert([stored(ANN, 'a', 100)])
        expect(yield* jobsSince(messages, Directory.empty(), 0)).toEqual([])
      }),
    ))
})

describe('unansweredBy', () => {
  const jobOf = (id: string): Job =>
    jobOfMessage(Option.getOrThrow(fromStored(stored(ANN, id, 100))))

  const jobs = [jobOf('a'), jobOf('b'), jobOf('c')]

  const scoredOf = (ids: ReadonlyArray<string>) =>
    HashSet.fromIterable(Array.map(ids, id => jobKeyOf(jobOf(id))))

  const idsLeft = (left: ReadonlyArray<Job>) =>
    Array.map(left, job => job.key.id)

  it('keeps a job one of the classifiers has not scored', () => {
    expect(
      idsLeft(unansweredBy(jobs, [scoredOf(['a', 'b']), scoredOf(['a'])])),
    ).toEqual(['b', 'c'])
  })

  it('drops a job only when every classifier has scored it', () => {
    expect(
      idsLeft(
        unansweredBy(jobs, [scoredOf(['a', 'b', 'c']), scoredOf(['b', 'c'])]),
      ),
    ).toEqual(['a'])
  })

  it('has nothing left when all of them have scored everything', () => {
    expect(
      unansweredBy(jobs, [
        scoredOf(['a', 'b', 'c']),
        scoredOf(['a', 'b', 'c']),
      ]),
    ).toEqual([])
  })

  it('keeps every job when no classifier has scored anything', () => {
    expect(idsLeft(unansweredBy(jobs, [scoredOf([]), scoredOf([])]))).toEqual([
      'a',
      'b',
      'c',
    ])
  })

  it('has nothing to answer with no classifier', () => {
    expect(unansweredBy(jobs, [])).toEqual([])
  })

  it('has nothing left without jobs', () => {
    expect(unansweredBy([], [scoredOf(['a'])])).toEqual([])
  })
})
