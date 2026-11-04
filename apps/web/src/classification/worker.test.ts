import {
  Array,
  Context,
  Effect,
  Fiber,
  Layer,
  Option,
  Ref,
  Scope,
  Stream,
} from 'effect'
import { AiError } from 'effect/ai'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'

import { MessageStore } from '@robotina/whatsapp'
import type { MessageKey, StoredMessage } from '@robotina/whatsapp'

import { type ChatJid, decode } from '../domain/chatJid'
import { idOf } from '../domain/chatMessage'
import { ClassificationState } from '../domain/classificationState'
import { Answer } from '../domain/verdict'
import { ChatStore } from '../whatsapp/chatStore'
import { FIXTURE_CLASSIFIERS } from './fixture'
import { ClassificationStore, type Job, MAX_ATTEMPTS } from './store'
import {
  type Decide,
  NO_CLASSIFIER,
  classify,
  drainOnce,
  maybeMissingModel,
  run,
} from './worker'

// ---------------------------------------------------------------------------
// Fixtures

const ANN: ChatJid = Option.getOrThrow(decode('5491112345678@s.whatsapp.net'))

const keyOf = (id: string, fromMe = false): MessageKey => ({
  remoteJid: ANN,
  fromMe,
  id,
})

/** A stored text message: the protobuf of `conversation: text`. */
const textBytes = (text: string): Uint8Array => {
  const utf8 = new TextEncoder().encode(text)
  return new Uint8Array([0x0a, utf8.length, ...utf8])
}

const stored = (
  id: string,
  text: string,
  timestamp: number,
  fromMe = false,
): StoredMessage => ({
  key: keyOf(id, fromMe),
  timestamp,
  status: 4,
  ...(fromMe ? {} : { pushName: 'Ann' }),
  message: textBytes(text),
})

const jobOf = (id: string, timestamp: number): Job => ({
  chatJid: ANN,
  messageId: idOf(keyOf(id)),
  key: keyOf(id),
  timestamp,
  attempts: 0,
})

const answersOf = (
  ids: ReadonlyArray<string>,
): Record<string, Option.Option<Answer>> =>
  Object.fromEntries(
    Array.map(ids, id => [id, Option.some(Answer.YesNo({ probability: 0.9 }))]),
  )

const layers = Layer.mergeAll(
  MessageStore.layerMemory,
  ChatStore.layerMemory,
  ClassificationStore.layerMemory,
)

const makeDependencies = (decide: Decide) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(layers)
    const messages = Context.get(context, MessageStore)
    const chats = Context.get(context, ChatStore)
    const store = Context.get(context, ClassificationStore)
    // The store starts empty; the worker scores whatever it holds.
    yield* store.saveClassifiers(FIXTURE_CLASSIFIERS)

    return {
      store,
      messages,
      directory: chats.directory,
      decide,
      modelId: 'test-model',
    }
  })

/** Records every input it is asked about and answers yes to everything. */
const recordingDecide = Effect.gen(function* () {
  const inputs = yield* Ref.make<ReadonlyArray<unknown>>([])
  const decide: Decide = (input, classifiers) =>
    Ref.update(inputs, current => [...current, input]).pipe(
      Effect.as(answersOf(Array.map(classifiers, classifier => classifier.id))),
    )

  return { decide, inputs }
})

const failingDecide: Decide = () =>
  Effect.fail(
    new AiError.AiError({
      module: 'test',
      method: 'decide',
      reason: new AiError.InternalProviderError({
        description: 'the model is down',
      }),
    }),
  )

const provided = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>): Promise<A> =>
  Effect.runPromise(Effect.scoped(effect))

// ---------------------------------------------------------------------------

describe('classify', () => {
  it('reads the message and its context from the store and scores every enabled classifier', () =>
    provided(
      Effect.gen(function* () {
        const { decide, inputs } = yield* recordingDecide
        const dependencies = yield* makeDependencies(decide)
        yield* dependencies.messages.upsert([
          stored('1', 'Pudiste ver lo del presupuesto?', 100),
          stored('2', 'Sí, mañana te lo mando', 110, true),
          stored('3', 'ok dale, gracias', 120),
          stored('4', 'una más después', 130),
        ])

        const verdicts = yield* classify(dependencies, jobOf('3', 120))

        expect(Array.map(verdicts, verdict => verdict.classifierId)).toEqual(
          Array.map(FIXTURE_CLASSIFIERS, classifier => classifier.id),
        )
        expect(verdicts[0]).toMatchObject({
          chatJid: ANN,
          messageId: idOf(keyOf('3')),
          timestamp: 120,
          version: 1,
          modelId: 'test-model',
          answer: Answer.YesNo({ probability: 0.9 }),
        })
        expect(yield* Ref.get(inputs)).toEqual([
          {
            chat: { name: '5491112345678', kind: 'Person' },
            earlier: [
              { from: 'Ann', text: 'Pudiste ver lo del presupuesto?' },
              { from: 'You', text: 'Sí, mañana te lo mando' },
            ],
            message: {
              from: 'Ann',
              text: 'ok dale, gracias',
              sentAt: expect.any(String),
            },
          },
        ])
      }),
    ))

  it('yields nothing for a message the store no longer holds', () =>
    provided(
      Effect.gen(function* () {
        const { decide, inputs } = yield* recordingDecide
        const dependencies = yield* makeDependencies(decide)

        expect(yield* classify(dependencies, jobOf('9', 100))).toEqual([])
        expect(yield* Ref.get(inputs)).toEqual([])
      }),
    ))
})

describe('drainOnce', () => {
  it('settles each job of the batch and takes it off the queue', () =>
    provided(
      Effect.gen(function* () {
        const { decide } = yield* recordingDecide
        const dependencies = yield* makeDependencies(decide)
        yield* dependencies.messages.upsert([
          stored('1', 'hola', 100),
          stored('2', 'chau', 110),
        ])
        yield* dependencies.store.enqueue([jobOf('1', 100), jobOf('2', 110)])

        const processed = yield* drainOnce(dependencies)

        expect(processed).toBe(2)
        expect(yield* dependencies.store.pending).toBe(0)
        const verdicts = yield* dependencies.store.verdictsOf([
          idOf(keyOf('1')),
          idOf(keyOf('2')),
        ])
        expect(verdicts).toHaveLength(2 * FIXTURE_CLASSIFIERS.length)
      }),
    ))

  it('counts a failed attempt against a job the model could not score, and gives up after the last one', () =>
    provided(
      Effect.gen(function* () {
        const dependencies = yield* makeDependencies(failingDecide)
        yield* dependencies.messages.upsert([stored('1', 'hola', 100)])
        yield* dependencies.store.enqueue([jobOf('1', 100)])

        const attempts = yield* Effect.forEach(
          Array.range(1, MAX_ATTEMPTS),
          () => drainOnce(dependencies),
        )

        expect(attempts).toEqual(Array.makeBy(MAX_ATTEMPTS, () => 1))
        expect(yield* dependencies.store.pending).toBe(0)
        expect(yield* drainOnce(dependencies)).toBe(0)
      }),
    ))
})

describe('run', () => {
  it('reports working, then idle once the queue is drained, and nothing twice', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { decide } = yield* recordingDecide
        const dependencies = yield* makeDependencies(decide)
        yield* dependencies.messages.upsert([stored('1', 'hola', 100)])
        yield* dependencies.store.enqueue([jobOf('1', 100)])

        const states = yield* Stream.take(run(dependencies), 2).pipe(
          Stream.runCollect,
        )

        expect(states).toEqual([
          ClassificationState.Working({ pending: 1 }),
          ClassificationState.Idle(),
        ])
      }).pipe(Effect.scoped),
    ))

  it('reports off while no classifier is enabled', () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { decide } = yield* recordingDecide
        const dependencies = yield* makeDependencies(decide)
        yield* dependencies.store.saveClassifiers(
          Array.map(FIXTURE_CLASSIFIERS, classifier => ({
            ...classifier,
            isEnabled: false,
          })),
        )

        const fiber = yield* Stream.take(run(dependencies), 1).pipe(
          Stream.runCollect,
          Effect.forkScoped,
        )
        yield* TestClock.adjust('1 second')
        const states = yield* Fiber.join(fiber)

        expect(states).toEqual([
          ClassificationState.Off({ reason: NO_CLASSIFIER }),
        ])
      }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
    ))
})

describe('maybeMissingModel', () => {
  it('names the model an off reason says is not downloaded', () => {
    expect(maybeMissingModel('kev 0.6B is not downloaded')).toEqual(
      Option.some('kev 0.6B'),
    )
  })

  it('is none for any other reason, the one for no enabled classifier included', () => {
    expect(maybeMissingModel(NO_CLASSIFIER)).toEqual(Option.none())
    expect(maybeMissingModel('the engine is starting')).toEqual(Option.none())
  })
})
