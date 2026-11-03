import {
  Array,
  Context,
  Effect,
  Layer,
  Option,
  Order,
  Ref,
  Result,
} from 'effect'
import {
  Command,
  expectNoOutMessage,
  given,
  message,
  model,
  story,
} from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import {
  ModelCache,
  TransformersClient,
  transformersError,
} from '@robotina/ai-transformers'
import type { CachedFile } from '@robotina/ai-transformers'
import { FakeClient } from '@robotina/ai-transformers/testing'
import { Animation, Dialog } from '@robotina/ui'
import { AuthStore, MessageStore } from '@robotina/whatsapp'

import { Engine } from '../../../ai/engine'
import { FIXTURE_CLASSIFIERS } from '../../../classification/fixture'
import {
  ClassificationStore,
  ClassificationStoreError,
} from '../../../classification/store'
import {
  DEFAULTS,
  DEFAULT_DECISION_MODEL_ID,
  withBusinessDescription,
} from '../../../domain/appSettings'
import type { Classifier } from '../../../domain/classifier'
import { Target } from '../../../domain/classifierFilter'
import * as ClassifierTest from '../../../domain/classifierTest'
import { Link } from '../../../domain/session'
import type { Candidate } from '../../../domain/testGeneration'
import { Answer } from '../../../domain/verdict'
import { SettingsStore } from '../../../settings/store'
import { ChatStore } from '../../../whatsapp/chatStore'
import { Database, type DatabaseService } from '../../../whatsapp/database'
import {
  AddState,
  CheckLanguageModel,
  DeleteTest,
  GenerateFailure,
  GenerateState,
  GenerateTests,
  Generator,
  LoadTests,
  Loaded,
  Message,
  type Model,
  RunFailure,
  RunState,
  RunTests,
  SaveGenerated,
  SaveTest,
  init,
  receiveClassifier,
  update,
} from './tests'

const findFixture = (id: string): Classifier =>
  Option.getOrThrow(
    Array.findFirst(FIXTURE_CLASSIFIERS, each => each.id === id),
  )

const area = findFixture('area')

const urgent = findFixture('urgent')

const caseOf = (
  id: string,
  createdAt: number,
  classifier: Classifier = area,
  expected: Target = Target.Label({ label: 'ventas' }),
): ClassifierTest.TestCase =>
  ClassifierTest.make({
    id,
    classifierId: classifier.id,
    text: `message ${id}`,
    context: '',
    expected,
    source: 'Typed',
    createdAt,
  })

const first = caseOf('first', 1)

const second = caseOf('second', 2)

const salesAnswer = Answer.Choice({
  label: 'ventas',
  probabilities: { contabilidad: 0.1, soporte: 0.2, ventas: 0.7 },
  confidence: 0.4,
})

const sent = (start: Model, ...messages: ReadonlyArray<Message>): Model =>
  Array.reduce(messages, start, (current, next) => update(current, next).model)

const freshModel = (classifier: Classifier = area): Model =>
  init(classifier).model

const loadedModel = (
  tests: ReadonlyArray<ClassifierTest.TestCase>,
  classifier: Classifier = area,
): Model => sent(freshModel(classifier), Message.CompletedLoadTests({ tests }))

const withDraftText = (current: Model, value = 'Quiero comprar'): Model =>
  sent(current, Message.UpdatedDraftText({ value }))

const testsOfModel = (current: Model): ReadonlyArray<ClassifierTest.TestCase> =>
  Loaded.matchOrElse<ReadonlyArray<ClassifierTest.TestCase>>(
    current.loaded,
    { Loaded: ({ tests }) => tests },
    () => [],
  )

describe('init', () => {
  test('starts loading, on the first target, and issues LoadTests', () => {
    const initial = init(area)

    expect(initial.model.classifier).toEqual(area)
    expect(initial.model.loaded).toEqual(Loaded.Loading())
    expect(initial.model.draft).toEqual({
      text: '',
      context: '',
      targetKey: 'label:contabilidad',
    })
    expect(initial.model.isContextOpen).toBe(false)
    expect(initial.model.add).toEqual(AddState.Idle())
    expect(initial.model.run).toEqual(RunState.Idle())
    expect(initial.model.deleting).toEqual([])
    expect(initial.commands).toHaveLength(1)
    expect(initial.commands?.[0]).toMatchObject({
      name: 'LoadTests',
      args: { classifierId: 'area' },
    })
  })

  test('a yes or no starts on yes', () => {
    expect(freshModel(urgent).draft.targetKey).toBe('label:yes')
  })
})

describe('loading', () => {
  test('CompletedLoadTests keeps the cases', () => {
    story(
      update,
      given(freshModel()),
      message(Message.CompletedLoadTests({ tests: [first, second] })),
      model(current => {
        expect(current.loaded).toEqual(
          Loaded.Loaded({ tests: [first, second] }),
        )
      }),
      Command.expectNone(),
      expectNoOutMessage(),
    )
  })

  test('FailedLoadTests keeps the reason and ClickedRetryLoad loads again', () => {
    story(
      update,
      given(freshModel()),
      message(Message.FailedLoadTests({ reason: 'disk full' })),
      model(current => {
        expect(current.loaded).toEqual(Loaded.Failed({ reason: 'disk full' }))
      }),
      message(Message.ClickedRetryLoad()),
      model(current => {
        expect(current.loaded).toEqual(Loaded.Loading())
      }),
      Command.expectExact(LoadTests({ classifierId: 'area' })),
      Command.resolve(
        LoadTests,
        Message.CompletedLoadTests({ tests: [first] }),
      ),
      model(current => {
        expect(current.loaded).toEqual(Loaded.Loaded({ tests: [first] }))
      }),
    )
  })

  test('ClickedRetryLoad does nothing unless the load failed', () => {
    const loaded = loadedModel([first])

    story(
      update,
      given(loaded),
      message(Message.ClickedRetryLoad()),
      model(current => {
        expect(current).toBe(loaded)
      }),
      Command.expectNone(),
    )
  })
})

describe('the form', () => {
  test('typing changes the draft', () => {
    const current = sent(
      freshModel(),
      Message.UpdatedDraftText({ value: 'Quiero comprar' }),
      Message.UpdatedDraftContext({ value: 'Lucía: hola' }),
    )

    expect(current.draft.text).toBe('Quiero comprar')
    expect(current.draft.context).toBe('Lucía: hola')
  })

  test('ToggledContext opens and closes the disclosure', () => {
    const opened = sent(freshModel(), Message.ToggledContext({ isOpen: true }))

    expect(opened.isContextOpen).toBe(true)
    expect(
      sent(opened, Message.ToggledContext({ isOpen: false })).isContextOpen,
    ).toBe(false)
  })

  test('SelectedExpected picks one of the classifier targets and ignores another', () => {
    const picked = sent(
      freshModel(),
      Message.SelectedExpected({ key: 'label:ventas' }),
    )

    expect(picked.draft.targetKey).toBe('label:ventas')
    expect(
      sent(picked, Message.SelectedExpected({ key: 'label:nope' })).draft
        .targetKey,
    ).toBe('label:ventas')
  })
})

describe('adding a test', () => {
  test('ClickedAdd without text issues nothing', () => {
    story(
      update,
      given(sent(loadedModel([]), Message.UpdatedDraftText({ value: '  ' }))),
      message(Message.ClickedAdd()),
      model(current => {
        expect(current.add).toEqual(AddState.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('ClickedAdd saves the draft and the classifier', () => {
    const ready = sent(
      withDraftText(loadedModel([])),
      Message.SelectedExpected({ key: 'label:ventas' }),
    )

    story(
      update,
      given(ready),
      message(Message.ClickedAdd()),
      model(current => {
        expect(current.add).toEqual(AddState.Saving())
      }),
      Command.expectExact(SaveTest({ classifier: area, draft: ready.draft })),
      expectNoOutMessage(),
      Command.resolve(SaveTest, Message.CompletedSaveTest({ test: first })),
    )
  })

  test('ClickedAdd while saving issues nothing more', () => {
    const saving = update(withDraftText(loadedModel([])), Message.ClickedAdd())
    const again = update(saving.model, Message.ClickedAdd())

    expect(saving.commands).toHaveLength(1)
    expect(again.model).toBe(saving.model)
    expect(again.commands).toBeUndefined()
  })

  test('CompletedSaveTest appends the case and clears the text and context but keeps the target', () => {
    const ready = sent(
      withDraftText(loadedModel([first])),
      Message.UpdatedDraftContext({ value: 'Lucía: hola' }),
      Message.SelectedExpected({ key: 'label:soporte' }),
    )

    story(
      update,
      given(ready),
      message(Message.ClickedAdd()),
      Command.resolve(SaveTest, Message.CompletedSaveTest({ test: second })),
      model(current => {
        expect(testsOfModel(current)).toEqual([first, second])
        expect(current.add).toEqual(AddState.Idle())
        expect(current.draft).toEqual({
          text: '',
          context: '',
          targetKey: 'label:soporte',
        })
      }),
    )
  })

  test('FailedSaveTest keeps the reason and the draft', () => {
    const ready = withDraftText(loadedModel([]))

    story(
      update,
      given(ready),
      message(Message.ClickedAdd()),
      Command.resolve(
        SaveTest,
        Message.FailedSaveTest({ reason: 'disk full' }),
      ),
      model(current => {
        expect(current.add).toEqual(AddState.Failed({ reason: 'disk full' }))
        expect(current.draft.text).toBe('Quiero comprar')
      }),
      message(Message.ClickedAdd()),
      model(current => {
        expect(current.add).toEqual(AddState.Saving())
      }),
      Command.expectExact(SaveTest({ classifier: area, draft: ready.draft })),
      Command.resolve(SaveTest, Message.CompletedSaveTest({ test: first })),
    )
  })
})

describe('deleting a test', () => {
  test('ClickedDelete marks the case as deleting and issues DeleteTest', () => {
    story(
      update,
      given(loadedModel([first, second])),
      message(Message.ClickedDelete({ id: 'first' })),
      model(current => {
        expect(current.deleting).toEqual(['first'])
        expect(testsOfModel(current)).toEqual([first, second])
      }),
      Command.expectExact(DeleteTest({ id: 'first' })),
      Command.resolve(DeleteTest, Message.CompletedDeleteTest({ id: 'first' })),
      model(current => {
        expect(current.deleting).toEqual([])
        expect(testsOfModel(current)).toEqual([second])
      }),
    )
  })

  test('ClickedDelete on a case already being deleted issues nothing', () => {
    const deleting = update(
      loadedModel([first]),
      Message.ClickedDelete({ id: 'first' }),
    )
    const again = update(deleting.model, Message.ClickedDelete({ id: 'first' }))

    expect(again.model).toBe(deleting.model)
    expect(again.commands).toBeUndefined()
  })

  test('FailedDeleteTest keeps the case, frees its button and says why', () => {
    const current = sent(
      loadedModel([first]),
      Message.ClickedDelete({ id: 'first' }),
      Message.FailedDeleteTest({ id: 'first', reason: 'disk full' }),
    )

    expect(current.deleting).toEqual([])
    expect(testsOfModel(current)).toEqual([first])
    expect(current.add).toEqual(AddState.Failed({ reason: 'disk full' }))
  })

  test('FailedDeleteTest leaves a save in flight alone', () => {
    const current = sent(
      withDraftText(loadedModel([first])),
      Message.ClickedAdd(),
      Message.ClickedDelete({ id: 'first' }),
      Message.FailedDeleteTest({ id: 'first', reason: 'disk full' }),
    )

    expect(current.add).toEqual(AddState.Saving())
  })
})

describe('running the tests', () => {
  test('ClickedRunAll without cases issues nothing', () => {
    story(
      update,
      given(loadedModel([])),
      message(Message.ClickedRunAll()),
      model(current => {
        expect(current.run).toEqual(RunState.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('ClickedRunAll before the cases are loaded issues nothing', () => {
    story(
      update,
      given(freshModel()),
      message(Message.ClickedRunAll()),
      Command.expectNone(),
    )
    story(
      update,
      given(
        sent(freshModel(), Message.FailedLoadTests({ reason: 'disk full' })),
      ),
      message(Message.ClickedRunAll()),
      Command.expectNone(),
    )
  })

  test('ClickedRunAll runs the loaded cases and counts them', () => {
    story(
      update,
      given(loadedModel([first, second])),
      message(Message.ClickedRunAll()),
      model(current => {
        expect(current.run).toEqual(RunState.Running({ total: 2 }))
      }),
      Command.expectExact(
        RunTests({ classifier: area, tests: [first, second] }),
      ),
      expectNoOutMessage(),
      Command.resolve(RunTests, Message.CompletedRunTests({ tests: [] })),
    )
  })

  test('ClickedRunAll while running issues nothing more', () => {
    const running = update(loadedModel([first]), Message.ClickedRunAll())
    const again = update(running.model, Message.ClickedRunAll())

    expect(running.commands).toHaveLength(1)
    expect(again.model).toBe(running.model)
    expect(again.commands).toBeUndefined()
  })

  test('CompletedRunTests replaces the cases by id and keeps the others', () => {
    const judgedFirst = ClassifierTest.judge(
      first,
      area,
      Option.some(salesAnswer),
    )
    const added = caseOf('added', 3)

    story(
      update,
      given(loadedModel([first, second, added])),
      message(Message.ClickedRunAll()),
      Command.resolve(
        RunTests,
        Message.CompletedRunTests({ tests: [judgedFirst] }),
      ),
      model(current => {
        expect(current.run).toEqual(RunState.Idle())
        expect(testsOfModel(current)).toEqual([judgedFirst, second, added])
      }),
    )
  })

  test.each([
    [RunFailure.ModelNotDownloaded({ modelId: DEFAULT_DECISION_MODEL_ID })],
    [RunFailure.EngineUnavailable()],
    [RunFailure.Other({ reason: 'out of memory' })],
  ])('a failed run keeps the failure: %j', failure => {
    story(
      update,
      given(loadedModel([first])),
      message(Message.ClickedRunAll()),
      Command.resolve(RunTests, Message.FailedRunTests({ failure })),
      model(current => {
        expect(current.run).toEqual(RunState.Failed({ failure }))
        expect(testsOfModel(current)).toEqual([first])
      }),
      message(Message.ClickedRunAll()),
      model(current => {
        expect(current.run).toEqual(RunState.Running({ total: 1 }))
      }),
      Command.resolve(RunTests, Message.CompletedRunTests({ tests: [] })),
    )
  })
})

describe('receiveClassifier', () => {
  const edited: Classifier = modifyFields(area, {
    version: () => 2,
    question: () => '¿Otra pregunta sobre message?',
  })

  test('replaces the classifier and keeps a target it still offers', () => {
    const picked = sent(
      loadedModel([first]),
      Message.SelectedExpected({ key: 'label:ventas' }),
    )
    const received = receiveClassifier(picked, edited)

    expect(received.classifier).toEqual(edited)
    expect(received.draft.targetKey).toBe('label:ventas')
    expect(received.loaded).toEqual(picked.loaded)
  })

  test('moves the draft to the first target when the old one is gone', () => {
    const picked = sent(
      freshModel(),
      Message.SelectedExpected({ key: 'label:ventas' }),
    )
    const renamed: Classifier = modifyFields(edited, {
      kind: () => urgent.kind,
    })

    expect(receiveClassifier(picked, renamed).draft.targetKey).toBe('label:yes')
  })

  test('outcomes of an earlier version read as not run', () => {
    const judged = ClassifierTest.judge(first, area, Option.some(salesAnswer))
    const received = receiveClassifier(loadedModel([judged]), edited)

    expect(
      Option.isNone(
        ClassifierTest.currentOutcome(
          Option.getOrThrow(Array.head(testsOfModel(received))),
          received.classifier,
        ),
      ),
    ).toBe(true)
  })
})

// COMMANDS

const makeDatabase = Effect.gen(function* () {
  const context = yield* Layer.build(
    Layer.mergeAll(
      AuthStore.layerMemory,
      MessageStore.layerMemory,
      ChatStore.layerMemory,
      ClassificationStore.layerMemory,
      SettingsStore.layerMemory,
    ),
  )

  return {
    auth: Context.get(context, AuthStore),
    messages: Context.get(context, MessageStore),
    chats: Context.get(context, ChatStore),
    classification: Context.get(context, ClassificationStore),
    settings: Context.get(context, SettingsStore),
    link: Link.Unlinked(),
  }
})

type TestDatabase = Effect.Success<typeof makeDatabase>

const withDatabase = <A>(
  effect: Effect.Effect<A, never, DatabaseService>,
  database: TestDatabase,
) =>
  effect.pipe(
    Effect.provideService(Database._tag, Ref.makeUnsafe(Option.some(database))),
  )

const withFailingStore = (
  database: TestDatabase,
  reason: string,
): TestDatabase => ({
  ...database,
  classification: {
    ...database.classification,
    testsOf: () => Effect.fail(new ClassificationStoreError({ reason })),
    saveTests: () => Effect.fail(new ClassificationStoreError({ reason })),
    deleteTest: () => Effect.fail(new ClassificationStoreError({ reason })),
  },
})

const NOT_OPEN = 'The database is not open yet.'

describe('LoadTests', () => {
  test('reads only the cases of the classifier', async () => {
    const urgentCase = caseOf(
      'urgent-case',
      3,
      urgent,
      Target.Label({ label: 'yes' }),
    )
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.classification.saveTests([first, second, urgentCase])

        return yield* withDatabase(
          LoadTests({ classifierId: 'area' }).effect,
          database,
        )
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedLoadTests')
    if (result._tag !== 'CompletedLoadTests') {
      return
    }
    expect(
      Array.sort(
        Array.map(result.tests, ({ id }) => id),
        Order.String,
      ),
    ).toEqual(['first', 'second'])
  })

  test('says the database is not open without one', async () => {
    const result = await Effect.runPromise(
      LoadTests({ classifierId: 'area' }).effect.pipe(
        Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
      ),
    )

    expect(result).toEqual(Message.FailedLoadTests({ reason: NOT_OPEN }))
  })

  test('fails with the reason the store gives', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* withDatabase(
          LoadTests({ classifierId: 'area' }).effect,
          withFailingStore(database, 'disk full'),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(Message.FailedLoadTests({ reason: 'disk full' }))
  })
})

describe('SaveTest', () => {
  const draft = {
    text: '  Quiero comprar  ',
    context: 'Lucía: hola',
    targetKey: 'label:ventas',
  }

  test('stores a typed case under a fresh id with the target and the clock', async () => {
    const { result, stored } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        const outcome = yield* withDatabase(
          SaveTest({ classifier: area, draft }).effect,
          database,
        )
        const tests = yield* database.classification.testsOf('area')

        return { result: outcome, stored: tests }
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedSaveTest')
    if (result._tag !== 'CompletedSaveTest') {
      return
    }
    expect(stored).toEqual([result.test])
    expect(result.test.id).not.toBe('')
    expect(result.test.classifierId).toBe('area')
    expect(result.test.text).toBe('Quiero comprar')
    expect(result.test.context).toBe('Lucía: hola')
    expect(result.test.expected).toEqual(Target.Label({ label: 'ventas' }))
    expect(result.test.source).toBe('Typed')
    expect(result.test.maybeOutcome).toEqual(Option.none())
    expect(result.test.createdAt).toBeGreaterThan(0)
  })

  test('fails when the target is not one the classifier offers', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* withDatabase(
          SaveTest({
            classifier: area,
            draft: { ...draft, targetKey: 'label:nope' },
          }).effect,
          database,
        )
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('FailedSaveTest')
  })

  test('says the database is not open without one', async () => {
    const result = await Effect.runPromise(
      SaveTest({ classifier: area, draft }).effect.pipe(
        Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
      ),
    )

    expect(result).toEqual(Message.FailedSaveTest({ reason: NOT_OPEN }))
  })

  test('fails with the reason the store gives', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* withDatabase(
          SaveTest({ classifier: area, draft }).effect,
          withFailingStore(database, 'disk full'),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(Message.FailedSaveTest({ reason: 'disk full' }))
  })
})

describe('DeleteTest', () => {
  test('forgets the case', async () => {
    const { result, remaining } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.classification.saveTests([first, second])
        const outcome = yield* withDatabase(
          DeleteTest({ id: 'first' }).effect,
          database,
        )
        const tests = yield* database.classification.testsOf('area')

        return { result: outcome, remaining: tests }
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(Message.CompletedDeleteTest({ id: 'first' }))
    expect(remaining).toEqual([second])
  })

  test('says the database is not open without one', async () => {
    const result = await Effect.runPromise(
      DeleteTest({ id: 'first' }).effect.pipe(
        Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
      ),
    )

    expect(result).toEqual(
      Message.FailedDeleteTest({ id: 'first', reason: NOT_OPEN }),
    )
  })

  test('fails with the reason the store gives', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* withDatabase(
          DeleteTest({ id: 'first' }).effect,
          withFailingStore(database, 'disk full'),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedDeleteTest({ id: 'first', reason: 'disk full' }),
    )
  })
})

describe('RunTests', () => {
  const MODEL_FILE = 'onnx/model_q4f16.onnx'

  const kevFile: CachedFile = {
    modelId: DEFAULT_DECISION_MODEL_ID,
    url: `https://huggingface.co/${DEFAULT_DECISION_MODEL_ID}/resolve/main/${MODEL_FILE}`,
    file: MODEL_FILE,
    size: 1_000,
  }

  const urgentCase = (id: string, text: string, createdAt: number) =>
    ClassifierTest.make({
      id,
      classifierId: urgent.id,
      text,
      context: 'Lucía: hola',
      expected: Target.Label({ label: 'yes' }),
      source: 'Typed',
      createdAt,
    })

  const makeEngine = (
    script: Partial<FakeClient.Script>,
    cached: ReadonlyArray<CachedFile>,
  ) =>
    Effect.gen(function* () {
      const fake = yield* FakeClient.make({
        generate: () => [],
        cached,
        ...script,
      })
      const context = yield* Layer.build(
        ModelCache.layer.pipe(
          Layer.provide(Layer.succeed(TransformersClient, fake.client)),
        ),
      )
      const engine: Engine = {
        client: fake.client,
        cache: Context.get(context, ModelCache),
        runtime: FakeClient.defaultRuntime,
      }

      return { fake, engine }
    })

  const run = (
    tests: ReadonlyArray<ClassifierTest.TestCase>,
    maybeEngine: Option.Option<Engine>,
    database: TestDatabase,
  ) =>
    RunTests({ classifier: urgent, tests }).effect.pipe(
      Effect.provideService(Engine._tag, Ref.makeUnsafe(maybeEngine)),
      Effect.provideService(
        Database._tag,
        Ref.makeUnsafe(Option.some(database)),
      ),
    )

  test('says the engine is not running when there is none', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* run([], Option.none(), database)
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedRunTests({ failure: RunFailure.EngineUnavailable() }),
    )
  })

  test('says kev is not downloaded when its files are not cached', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        const { engine } = yield* makeEngine({}, [])

        return yield* run([], Option.some(engine), database)
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedRunTests({
        failure: RunFailure.ModelNotDownloaded({
          modelId: DEFAULT_DECISION_MODEL_ID,
        }),
      }),
    )
  })

  test('judges every case with one load, marks the one that errors, and stores them', async () => {
    const tests = [
      urgentCase('says-yes', 'Necesito una respuesta hoy', 1),
      urgentCase('says-no', 'Sin apuro, gracias', 2),
      urgentCase('breaks', 'boom', 3),
    ]
    const { result, requests, stored } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.classification.saveTests(tests)
        const { fake, engine } = yield* makeEngine(
          {
            decide: request =>
              request.state.includes('boom')
                ? transformersError('UnsupportedInput', { detail: 'too long' })
                : {
                    probabilities: [
                      request.state.includes('Sin apuro')
                        ? [0.9, 0.1]
                        : [0.2, 0.8],
                    ],
                    inputTokens: 10,
                    stateTokens: 8,
                    stateTruncated: false,
                  },
          },
          [kevFile],
        )
        const outcome = yield* run(tests, Option.some(engine), database)

        return {
          result: outcome,
          requests: yield* Ref.get(fake.requests),
          stored: yield* database.classification.testsOf('urgent'),
        }
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedRunTests')
    if (result._tag !== 'CompletedRunTests') {
      return
    }
    expect(Array.map(result.tests, ({ id }) => id)).toEqual([
      'says-yes',
      'says-no',
      'breaks',
    ])
    const outcomes = Array.map(result.tests, ({ maybeOutcome }) =>
      Option.map(maybeOutcome, outcome => outcome._tag),
    )
    expect(outcomes).toEqual([
      Option.some('Passed'),
      Option.some('Failed'),
      Option.some('Errored'),
    ])
    expect(result.tests[0]?.maybeOutcome).toEqual(
      Option.some(
        ClassifierTest.Outcome.Passed({
          version: urgent.version,
          answer: Answer.YesNo({ probability: 0.8 }),
        }),
      ),
    )
    expect(
      Array.filter(requests, request => request._tag === 'Decide'),
    ).toHaveLength(3)
    expect(
      Array.map(stored, ({ maybeOutcome }) => Option.isSome(maybeOutcome)),
    ).toEqual([true, true, true])
    expect(
      Array.filterMap(requests, request =>
        request._tag === 'Decide'
          ? Result.succeed(request.request.state)
          : Result.failVoid,
      )[0],
    ).toContain('Necesito una respuesta hoy')
  })

  test('says the database is not open without one when the scoring is done', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { engine } = yield* makeEngine(
          {
            decide: () => ({
              probabilities: [[0.2, 0.8]],
              inputTokens: 10,
              stateTokens: 8,
              stateTruncated: false,
            }),
          },
          [kevFile],
        )

        return yield* RunTests({
          classifier: urgent,
          tests: [urgentCase('only', 'Hoy', 1)],
        }).effect.pipe(
          Effect.provideService(
            Engine._tag,
            Ref.makeUnsafe(Option.some(engine)),
          ),
          Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedRunTests({
        failure: RunFailure.Other({ reason: NOT_OPEN }),
      }),
    )
  })
})

describe('Generate with AI', () => {
  const qwen = 'onnx-community/Qwen3-0.6B-ONNX'

  const firstCandidate: Candidate = {
    index: 0,
    text: 'Hola, cuánto sale una limpieza?',
    expected: Target.Label({ label: 'ventas' }),
    isKept: false,
  }

  const secondCandidate: Candidate = {
    index: 1,
    text: 'se me cayó el empaste',
    expected: Target.Label({ label: 'soporte' }),
    isKept: false,
  }

  const candidates: ReadonlyArray<Candidate> = [firstCandidate, secondCandidate]

  const settledOpening = Command.resolveAll(
    [Dialog.ShowDialog, Dialog.Message.SucceededShowDialog()],
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
    [
      Animation.WaitForAnimationSettled,
      Animation.Message.EndedAnimation({ generation: 1 }),
    ],
  )

  const settledClosing = Command.resolveAll(
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 2 }),
    ],
    [
      Animation.WaitForAnimationSettled,
      Animation.Message.EndedAnimation({ generation: 2 }),
    ],
    [Dialog.CloseDialog, Dialog.Message.CompletedCloseDialog()],
  )

  const opened = (current: Model = loadedModel([])): Model =>
    sent(
      current,
      Message.ClickedGenerate(),
      Message.CompletedCheckLanguageModel({ maybeModelId: Option.some(qwen) }),
    )

  const reviewing = (): Model =>
    sent(
      opened(),
      Message.ClickedStartGenerate(),
      Message.CompletedGenerateTests({ modelId: qwen, candidates }),
    )

  test('ClickedGenerate opens the dialog, resets the state and looks for a language model', () => {
    story(
      update,
      given(loadedModel([])),
      message(Message.ClickedGenerate()),
      model(current => {
        expect(current.generator).toEqual(Generator.Checking())
        expect(current.generate).toEqual(GenerateState.Idle())
        expect(current.perAnswer).toBe('3')
      }),
      Command.expectHas(CheckLanguageModel()),
      Command.resolve(
        CheckLanguageModel,
        Message.CompletedCheckLanguageModel({ maybeModelId: Option.none() }),
      ),
      model(current => {
        expect(current.generator).toEqual(Generator.Missing())
        expect(current.generateDialog.isOpen).toBe(true)
      }),
      settledOpening,
    )
  })

  test('the generator is ready once a language model is found', () => {
    expect(opened().generator).toEqual(Generator.Ready({ modelId: qwen }))
  })

  test('ClickedStartGenerate writes with the model found and the count typed', () => {
    story(
      update,
      given(sent(opened(), Message.UpdatedPerAnswer({ value: '2' }))),
      message(Message.ClickedStartGenerate()),
      model(current => {
        expect(current.generate).toEqual(
          GenerateState.Generating({ modelId: qwen }),
        )
      }),
      Command.expectExact(
        GenerateTests({ classifier: area, modelId: qwen, perAnswer: 2 }),
      ),
      Command.resolve(
        GenerateTests,
        Message.CompletedGenerateTests({ modelId: qwen, candidates }),
      ),
      model(current => {
        expect(current.generate).toEqual(
          GenerateState.Reviewing({ candidates }),
        )
      }),
    )
  })

  test('ClickedStartGenerate waits for a model, a count that parses, and a state that is not under way', () => {
    const checking = sent(loadedModel([]), Message.ClickedGenerate())
    const zero = sent(opened(), Message.UpdatedPerAnswer({ value: '0' }))
    const generating = sent(opened(), Message.ClickedStartGenerate())

    expect(
      update(checking, Message.ClickedStartGenerate()).commands,
    ).toBeUndefined()
    expect(
      update(zero, Message.ClickedStartGenerate()).commands,
    ).toBeUndefined()
    expect(
      update(generating, Message.ClickedStartGenerate()).commands,
    ).toBeUndefined()
  })

  test('candidates arriving after the dialog closed are dropped', () => {
    const closed = sent(
      opened(),
      Message.GotGenerateDialogMessage({
        message: Dialog.Message.CompletedCloseDialog(),
      }),
    )

    expect(
      sent(
        closed,
        Message.CompletedGenerateTests({ modelId: qwen, candidates }),
      ).generate,
    ).toEqual(GenerateState.Idle())
  })

  test('a failure while generating is kept, and Try again starts over', () => {
    const failed = sent(
      opened(),
      Message.ClickedStartGenerate(),
      Message.FailedGenerateTests({
        failure: GenerateFailure.Other({ reason: 'out of memory' }),
      }),
    )

    expect(failed.generate).toEqual(
      GenerateState.Failed({
        failure: GenerateFailure.Other({ reason: 'out of memory' }),
      }),
    )
    expect(
      update(failed, Message.ClickedStartGenerate()).model.generate,
    ).toEqual(GenerateState.Generating({ modelId: qwen }))
  })

  test('ToggledCandidate keeps and drops one candidate', () => {
    const kept = sent(
      reviewing(),
      Message.ToggledCandidate({ index: 1, isKept: true }),
    )

    expect(kept.generate).toEqual(
      GenerateState.Reviewing({
        candidates: [firstCandidate, { ...secondCandidate, isKept: true }],
      }),
    )
  })

  test('ClickedAddGenerated saves the kept candidates, then adds the cases and closes the dialog', () => {
    const kept = sent(
      reviewing(),
      Message.ToggledCandidate({ index: 1, isKept: true }),
    )
    const generated = ClassifierTest.make({
      id: 'generated',
      classifierId: area.id,
      text: 'se me cayó el empaste',
      context: '',
      expected: Target.Label({ label: 'soporte' }),
      source: 'Generated',
      createdAt: 9,
    })

    story(
      update,
      given(reviewing()),
      message(Message.ClickedAddGenerated()),
      Command.expectNone(),
    )
    story(
      update,
      given(kept),
      message(Message.ClickedAddGenerated()),
      model(current => {
        expect(current.generate._tag).toBe('Adding')
      }),
      Command.expectExact(
        SaveGenerated({
          classifier: area,
          candidates: [firstCandidate, { ...secondCandidate, isKept: true }],
        }),
      ),
      Command.resolve(
        SaveGenerated,
        Message.CompletedSaveGenerated({ tests: [generated] }),
      ),
      model(current => {
        expect(testsOfModel(current)).toEqual([generated])
        expect(current.generate).toEqual(GenerateState.Idle())
        expect(current.generateDialog.isOpen).toBe(false)
      }),
      settledClosing,
    )
  })

  test('a failed save goes back to the review and says why', () => {
    const failed = sent(
      reviewing(),
      Message.ToggledCandidate({ index: 0, isKept: true }),
      Message.ClickedAddGenerated(),
      Message.FailedSaveGenerated({ reason: 'disk full' }),
    )

    expect(failed.generate._tag).toBe('Reviewing')
    expect(failed.add).toEqual(AddState.Failed({ reason: 'disk full' }))
  })

  describe('the Commands', () => {
    const qwenFile: CachedFile = {
      modelId: qwen,
      url: `https://huggingface.co/${qwen}/resolve/main/onnx/model_q4f16.onnx`,
      file: 'onnx/model_q4f16.onnx',
      size: 1_000,
    }

    const makeEngine = (
      script: Partial<FakeClient.Script>,
      cached: ReadonlyArray<CachedFile>,
    ) =>
      Effect.gen(function* () {
        const fake = yield* FakeClient.make({
          generate: () => [],
          cached,
          ...script,
        })
        const context = yield* Layer.build(
          ModelCache.layer.pipe(
            Layer.provide(Layer.succeed(TransformersClient, fake.client)),
          ),
        )
        const engine: Engine = {
          client: fake.client,
          cache: Context.get(context, ModelCache),
          runtime: FakeClient.defaultRuntime,
        }

        return { fake, engine }
      })

    const withEngine = (maybeEngine: Option.Option<Engine>) =>
      Effect.provideService(Engine._tag, Ref.makeUnsafe(maybeEngine))

    test('CheckLanguageModel finds the best downloaded language model, or none', async () => {
      const { found, missing, noEngine } = await Effect.runPromise(
        Effect.gen(function* () {
          const { engine } = yield* makeEngine({}, [qwenFile])
          const { engine: empty } = yield* makeEngine({}, [])

          return {
            found: yield* CheckLanguageModel().effect.pipe(
              withEngine(Option.some(engine)),
            ),
            missing: yield* CheckLanguageModel().effect.pipe(
              withEngine(Option.some(empty)),
            ),
            noEngine: yield* CheckLanguageModel().effect.pipe(
              withEngine(Option.none()),
            ),
          }
        }).pipe(Effect.scoped),
      )

      expect(found).toEqual(
        Message.CompletedCheckLanguageModel({
          maybeModelId: Option.some(qwen),
        }),
      )
      expect(missing).toEqual(
        Message.CompletedCheckLanguageModel({ maybeModelId: Option.none() }),
      )
      expect(noEngine).toEqual(
        Message.CompletedCheckLanguageModel({ maybeModelId: Option.none() }),
      )
    })

    test('GenerateTests briefs the model with the business and reads the examples back', async () => {
      const reply = JSON.stringify({
        examples: [
          { text: 'Hola, cuánto sale una limpieza?', expected: 'ventas' },
          { text: 'se me cayó el empaste', expected: 'soporte' },
          { text: 'qué onda', expected: 'otro' },
        ],
      })
      const { result, requests } = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          yield* database.settings.save(
            withBusinessDescription(DEFAULTS, 'una clínica dental'),
          )
          const { fake, engine } = yield* makeEngine(
            { generate: () => [reply] },
            [qwenFile],
          )
          const outcome = yield* GenerateTests({
            classifier: area,
            modelId: qwen,
            perAnswer: 2,
          }).effect.pipe(withEngine(Option.some(engine)), effect =>
            withDatabase(effect, database),
          )

          return { result: outcome, requests: yield* Ref.get(fake.requests) }
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.CompletedGenerateTests({ modelId: qwen, candidates }),
      )
      const generate = requests.find(request => request._tag === 'Generate')
      expect(generate?._tag).toBe('Generate')
      const prompt = JSON.stringify(
        generate?._tag === 'Generate' ? generate.request.messages : [],
      )
      expect(prompt).toContain('una clínica dental')
      expect(prompt).toContain('Write 2 messages for each answer')
      expect(prompt).toContain(area.question)
    })

    test('GenerateTests says the engine is not running without one', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase

          return yield* GenerateTests({
            classifier: area,
            modelId: qwen,
            perAnswer: 2,
          }).effect.pipe(withEngine(Option.none()), effect =>
            withDatabase(effect, database),
          )
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.FailedGenerateTests({
          failure: GenerateFailure.EngineUnavailable(),
        }),
      )
    })

    test('GenerateTests reports a model that fails', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          const { engine } = yield* makeEngine(
            {
              generate: () =>
                transformersError('UnsupportedInput', {
                  detail: 'too long',
                }),
            },
            [qwenFile],
          )

          return yield* GenerateTests({
            classifier: area,
            modelId: qwen,
            perAnswer: 2,
          }).effect.pipe(withEngine(Option.some(engine)), effect =>
            withDatabase(effect, database),
          )
        }).pipe(Effect.scoped),
      )

      expect(result._tag).toBe('FailedGenerateTests')
      expect(
        result._tag === 'FailedGenerateTests' ? result.failure._tag : '',
      ).toBe('Other')
    })

    test('SaveGenerated stores the kept candidates as generated cases', async () => {
      const { result, stored } = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          const saved = yield* SaveGenerated({
            classifier: area,
            candidates: [firstCandidate, { ...secondCandidate, isKept: true }],
          }).effect.pipe(effect => withDatabase(effect, database))

          return {
            result: saved,
            stored: yield* database.classification.testsOf(area.id),
          }
        }).pipe(Effect.scoped),
      )

      expect(result._tag).toBe('CompletedSaveGenerated')
      expect(stored).toHaveLength(1)
      expect(stored[0]).toMatchObject({
        classifierId: area.id,
        text: 'se me cayó el empaste',
        context: '',
        expected: Target.Label({ label: 'soporte' }),
        source: 'Generated',
      })
      expect(
        result._tag === 'CompletedSaveGenerated' ? result.tests : [],
      ).toEqual(stored)
    })

    test('SaveGenerated says the database is not open without one', async () => {
      const result = await Effect.runPromise(
        SaveGenerated({
          classifier: area,
          candidates: [{ ...firstCandidate, isKept: true }],
        }).effect.pipe(
          Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
        ),
      )

      expect(result).toEqual(Message.FailedSaveGenerated({ reason: NOT_OPEN }))
    })
  })
})
