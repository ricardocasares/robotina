import {
  Array,
  Context,
  Effect,
  Layer,
  Option,
  Order,
  Ref,
  Result,
  SubscriptionRef,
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

import { Engine } from '../../ai/engine'
import { FIXTURE_CLASSIFIERS } from '../../classification/fixture'
import {
  ClassificationStore,
  ClassificationStoreError,
} from '../../classification/store'
import {
  DEFAULTS,
  DEFAULT_DECISION_MODEL_ID,
  businessDescription,
  decisionModelId,
  maybeGeneratorModelId,
  withBusinessDescription,
  withDecisionModel,
  withGeneratorModel,
} from '../../domain/appSettings'
import type { Classifier } from '../../domain/classifier'
import { Target } from '../../domain/classifierFilter'
import * as ClassifierTest from '../../domain/classifierTest'
import { Link } from '../../domain/session'
import * as TestGeneration from '../../domain/testGeneration'
import type { Candidate } from '../../domain/testGeneration'
import { Answer } from '../../domain/verdict'
import { SettingsStore } from '../../settings/store'
import { ChatStore } from '../../whatsapp/chatStore'
import { Database, type DatabaseService } from '../../whatsapp/database'
import {
  ADD_DIALOG_ID,
  AddState,
  CheckLanguageModels,
  DeleteTest,
  GENERATE_DIALOG_ID,
  GenerateAnswer,
  GenerateFailure,
  GenerateState,
  LanguageModels,
  LoadSettings,
  LoadTests,
  Loaded,
  Message,
  type Model,
  RunFailure,
  RunState,
  RunTest,
  SaveGenerated,
  SaveGeneratorSettings,
  SaveTest,
  init,
  receiveClassifiers,
  receiveFilter,
  update,
} from './tests'

const findFixture = (id: string): Classifier =>
  Option.getOrThrow(
    Array.findFirst(FIXTURE_CLASSIFIERS, each => each.id === id),
  )

const area = findFixture('area')

const urgent = findFixture('urgent')

const both: ReadonlyArray<Classifier> = [area, urgent]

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

const urgentCaseOf = (id: string, createdAt: number) =>
  caseOf(id, createdAt, urgent, Target.Label({ label: 'yes' }))

const first = caseOf('first', 1)

const second = caseOf('second', 2)

const salesAnswer = Answer.Choice({
  label: 'ventas',
  probabilities: { contabilidad: 0.1, soporte: 0.2, ventas: 0.7 },
  confidence: 0.4,
})

const gemma = 'onnx-community/gemma-4-E2B-it-ONNX'

const qwen = 'onnx-community/Qwen3-0.6B-ONNX'

const sent = (start: Model, ...messages: ReadonlyArray<Message>): Model =>
  Array.reduce(messages, start, (current, next) => update(current, next).model)

const freshModel = (
  classifiers: ReadonlyArray<Classifier> = both,
  maybeFilter: Option.Option<string> = Option.none(),
): Model => init(classifiers, maybeFilter).model

const loadedModel = (
  tests: ReadonlyArray<ClassifierTest.TestCase>,
  classifiers: ReadonlyArray<Classifier> = both,
  maybeFilter: Option.Option<string> = Option.none(),
): Model =>
  sent(
    freshModel(classifiers, maybeFilter),
    Message.CompletedLoadTests({ tests }),
  )

const withDraftText = (current: Model, value = 'Quiero comprar'): Model =>
  sent(current, Message.UpdatedDraftText({ value }))

const testsOfModel = (current: Model): ReadonlyArray<ClassifierTest.TestCase> =>
  Loaded.matchOrElse<ReadonlyArray<ClassifierTest.TestCase>>(
    current.loaded,
    { Loaded: ({ tests }) => tests },
    () => [],
  )

const idsOf = (tests: ReadonlyArray<ClassifierTest.TestCase>) =>
  Array.map(tests, ({ id }) => id)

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

const dialogClosed = Message.GotGenerateDialogMessage({
  message: Dialog.Message.RequestedClose(),
})

describe('init', () => {
  test('starts loading every test and the settings, on the first classifier by name', () => {
    const initial = init(both, Option.none())

    expect(initial.model.classifiers).toEqual(both)
    expect(initial.model.maybeFilter).toEqual(Option.none())
    expect(initial.model.loaded).toEqual(Loaded.Loading())
    expect(initial.model.draft).toEqual({
      classifierId: 'area',
      text: '',
      context: '',
      targetKey: 'label:contabilidad',
    })
    expect(initial.model.generateClassifierId).toBe('area')
    expect(initial.model.isContextOpen).toBe(false)
    expect(initial.model.add).toEqual(AddState.Idle())
    expect(initial.model.run).toEqual(RunState.Idle())
    expect(initial.model.deleting).toEqual([])
    expect(initial.model.maybeDeleteFailure).toEqual(Option.none())
    expect(initial.model.languageModels).toEqual(LanguageModels.Checking())
    expect(initial.model.generate).toEqual(GenerateState.Idle())
    expect(initial.model.perAnswer).toBe('3')
    expect(initial.model.addDialog.id).toBe(ADD_DIALOG_ID)
    expect(initial.model.generateDialog.id).toBe(GENERATE_DIALOG_ID)
    expect(initial.commands).toHaveLength(2)
    expect(initial.commands?.[0]).toMatchObject({ name: 'LoadTests' })
    expect(initial.commands?.[1]).toMatchObject({ name: 'LoadSettings' })
  })

  test('the filter names the classifier the dialogs start on', () => {
    const initial = freshModel(both, Option.some('urgent'))

    expect(initial.maybeFilter).toEqual(Option.some('urgent'))
    expect(initial.draft.classifierId).toBe('urgent')
    expect(initial.draft.targetKey).toBe('label:yes')
    expect(initial.generateClassifierId).toBe('urgent')
  })

  test('a filter that names no classifier starts the dialogs on the first by name', () => {
    const initial = freshModel(both, Option.some('gone'))

    expect(initial.draft.classifierId).toBe('area')
    expect(initial.generateClassifierId).toBe('area')
  })

  test('without a classifier the dialogs start on nothing', () => {
    const initial = freshModel([])

    expect(initial.draft.classifierId).toBe('')
    expect(initial.draft.targetKey).toBe('')
    expect(initial.generateClassifierId).toBe('')
  })
})

describe('loading', () => {
  test('CompletedLoadTests keeps the tests of every classifier', () => {
    const urgentCase = urgentCaseOf('urgent-case', 3)

    story(
      update,
      given(freshModel()),
      message(
        Message.CompletedLoadTests({ tests: [first, second, urgentCase] }),
      ),
      model(current => {
        expect(current.loaded).toEqual(
          Loaded.Loaded({ tests: [first, second, urgentCase] }),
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
      Command.expectExact(LoadTests()),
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

  test('CompletedLoadSettings fills the business and the language model chosen', () => {
    story(
      update,
      given(freshModel()),
      message(
        Message.CompletedLoadSettings({
          business: 'una clínica dental',
          maybeGeneratorModelId: Option.some(qwen),
        }),
      ),
      model(current => {
        expect(current.business).toBe('una clínica dental')
        expect(current.maybeGeneratorModelId).toEqual(Option.some(qwen))
      }),
      Command.expectNone(),
    )
  })
})

describe('the classifiers and the filter', () => {
  const edited: Classifier = modifyFields(area, {
    version: () => 2,
    question: () => '¿Otra pregunta sobre message?',
  })

  test('receiveClassifiers replaces the list and keeps the tests', () => {
    const received = receiveClassifiers(loadedModel([first]), [edited, urgent])

    expect(received.classifiers).toEqual([edited, urgent])
    expect(received.loaded).toEqual(Loaded.Loaded({ tests: [first] }))
  })

  test('receiveClassifiers keeps a draft target the classifier still offers', () => {
    const picked = sent(
      freshModel(),
      Message.SelectedExpected({ key: 'label:ventas' }),
    )

    expect(receiveClassifiers(picked, [edited, urgent]).draft).toEqual({
      classifierId: 'area',
      text: '',
      context: '',
      targetKey: 'label:ventas',
    })
  })

  test('receiveClassifiers moves the draft to the first target when the old one is gone', () => {
    const picked = sent(
      freshModel(),
      Message.SelectedExpected({ key: 'label:ventas' }),
    )
    const renamed: Classifier = modifyFields(edited, {
      kind: () => urgent.kind,
    })

    expect(receiveClassifiers(picked, [renamed, urgent]).draft.targetKey).toBe(
      'label:yes',
    )
  })

  test('receiveClassifiers moves the dialogs off a classifier that was deleted', () => {
    const picked = sent(
      freshModel(),
      Message.SelectedAddClassifier({ id: 'urgent' }),
      Message.SelectedGenerateClassifier({ id: 'urgent' }),
    )
    const received = receiveClassifiers(picked, [area])

    expect(received.draft.classifierId).toBe('area')
    expect(received.draft.targetKey).toBe('label:contabilidad')
    expect(received.generateClassifierId).toBe('area')
  })

  test('receiveFilter changes the filter', () => {
    const received = receiveFilter(freshModel(), Option.some('urgent'))

    expect(received.maybeFilter).toEqual(Option.some('urgent'))
    expect(receiveFilter(received, Option.none()).maybeFilter).toEqual(
      Option.none(),
    )
  })

  test('a filter that names no classifier reads as no filter when running', () => {
    const current = receiveFilter(
      loadedModel([first, urgentCaseOf('u', 2)]),
      Option.some('gone'),
    )
    const result = update(current, Message.ClickedRunTests())

    expect(result.model.run).toEqual(
      RunState.Running({ pending: ['first', 'u'], finished: [] }),
    )
  })
})

describe('adding a test', () => {
  test('ClickedAddTest opens the dialog on a blank form on the first classifier', () => {
    const typed = sent(
      loadedModel([]),
      Message.SelectedAddClassifier({ id: 'urgent' }),
      Message.UpdatedDraftText({ value: 'left over' }),
      Message.ToggledContext({ isOpen: true }),
    )

    story(
      update,
      given(typed),
      message(Message.ClickedAddTest()),
      model(current => {
        expect(current.addDialog.isOpen).toBe(true)
        expect(current.draft).toEqual({
          classifierId: 'area',
          text: '',
          context: '',
          targetKey: 'label:contabilidad',
        })
        expect(current.isContextOpen).toBe(false)
        expect(current.add).toEqual(AddState.Idle())
      }),
      settledOpening,
    )
  })

  test('ClickedAddTest starts on the classifier of the filter', () => {
    const current = update(
      loadedModel([], both, Option.some('urgent')),
      Message.ClickedAddTest(),
    ).model

    expect(current.draft.classifierId).toBe('urgent')
    expect(current.draft.targetKey).toBe('label:yes')
  })

  test('ClickedAddTest without a classifier does nothing', () => {
    const empty = loadedModel([], [])

    story(
      update,
      given(empty),
      message(Message.ClickedAddTest()),
      model(current => {
        expect(current).toBe(empty)
      }),
      Command.expectNone(),
    )
  })

  test('SelectedAddClassifier changes the classifier and starts on its first answer, and ignores an unknown one', () => {
    const picked = sent(
      freshModel(),
      Message.SelectedExpected({ key: 'label:ventas' }),
      Message.SelectedAddClassifier({ id: 'urgent' }),
    )

    expect(picked.draft.classifierId).toBe('urgent')
    expect(picked.draft.targetKey).toBe('label:yes')
    expect(
      sent(picked, Message.SelectedAddClassifier({ id: 'gone' })).draft,
    ).toEqual(picked.draft)
  })

  test('SelectedExpected picks one of the answers of the classifier and ignores another', () => {
    const picked = sent(
      freshModel(),
      Message.SelectedExpected({ key: 'label:ventas' }),
    )

    expect(picked.draft.targetKey).toBe('label:ventas')
    expect(
      sent(picked, Message.SelectedExpected({ key: 'label:nope' })).draft
        .targetKey,
    ).toBe('label:ventas')
    expect(
      sent(picked, Message.SelectedExpected({ key: 'label:yes' })).draft
        .targetKey,
    ).toBe('label:ventas')
  })

  test('typing changes the draft and the disclosure opens', () => {
    const current = sent(
      freshModel(),
      Message.UpdatedDraftText({ value: 'Quiero comprar' }),
      Message.UpdatedDraftContext({ value: 'Lucía: hola' }),
      Message.ToggledContext({ isOpen: true }),
    )

    expect(current.draft.text).toBe('Quiero comprar')
    expect(current.draft.context).toBe('Lucía: hola')
    expect(current.isContextOpen).toBe(true)
    expect(
      sent(current, Message.ToggledContext({ isOpen: false })).isContextOpen,
    ).toBe(false)
  })

  test('ClickedSaveTest without text issues nothing', () => {
    story(
      update,
      given(sent(loadedModel([]), Message.UpdatedDraftText({ value: '  ' }))),
      message(Message.ClickedSaveTest()),
      model(current => {
        expect(current.add).toEqual(AddState.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('ClickedSaveTest saves the draft with the classifier it names', () => {
    const ready = sent(
      withDraftText(loadedModel([])),
      Message.SelectedAddClassifier({ id: 'urgent' }),
    )

    story(
      update,
      given(ready),
      message(Message.ClickedSaveTest()),
      model(current => {
        expect(current.add).toEqual(AddState.Saving())
      }),
      Command.expectExact(SaveTest({ classifier: urgent, draft: ready.draft })),
      expectNoOutMessage(),
      Command.resolve(SaveTest, Message.CompletedSaveTest({ test: first })),
      settledClosing,
    )
  })

  test('ClickedSaveTest while saving issues nothing more', () => {
    const saving = update(
      withDraftText(loadedModel([])),
      Message.ClickedSaveTest(),
    )
    const again = update(saving.model, Message.ClickedSaveTest())

    expect(saving.commands).toHaveLength(1)
    expect(again.model).toBe(saving.model)
    expect(again.commands).toBeUndefined()
  })

  test('ClickedSaveTest on a classifier that is gone says so', () => {
    const gone = receiveClassifiers(withDraftText(loadedModel([])), [])
    const result = update(gone, Message.ClickedSaveTest())

    expect(result.model.add._tag).toBe('Failed')
    expect(result.commands).toBeUndefined()
  })

  test('CompletedSaveTest adds the test, closes the dialog and keeps the draft for the next time', () => {
    const ready = sent(
      withDraftText(loadedModel([first])),
      Message.ClickedAddTest(),
      Message.UpdatedDraftText({ value: 'Quiero comprar' }),
      Message.UpdatedDraftContext({ value: 'Lucía: hola' }),
      Message.SelectedExpected({ key: 'label:soporte' }),
    )

    story(
      update,
      given(ready),
      message(Message.ClickedSaveTest()),
      Command.resolve(SaveTest, Message.CompletedSaveTest({ test: second })),
      model(current => {
        expect(testsOfModel(current)).toEqual([first, second])
        expect(current.add).toEqual(AddState.Idle())
        expect(current.addDialog.isOpen).toBe(false)
      }),
      settledClosing,
    )
  })

  test('FailedSaveTest keeps the reason and the draft, and saving again works', () => {
    const ready = withDraftText(loadedModel([]))

    story(
      update,
      given(ready),
      message(Message.ClickedSaveTest()),
      Command.resolve(
        SaveTest,
        Message.FailedSaveTest({ reason: 'disk full' }),
      ),
      model(current => {
        expect(current.add).toEqual(AddState.Failed({ reason: 'disk full' }))
        expect(current.draft.text).toBe('Quiero comprar')
      }),
      message(Message.ClickedSaveTest()),
      model(current => {
        expect(current.add).toEqual(AddState.Saving())
      }),
      Command.expectExact(SaveTest({ classifier: area, draft: ready.draft })),
      Command.resolve(SaveTest, Message.CompletedSaveTest({ test: first })),
      settledClosing,
    )
  })

  test('closing the dialog drops a failure', () => {
    const failed = sent(
      loadedModel([]),
      Message.ClickedAddTest(),
      Message.UpdatedDraftText({ value: 'Quiero comprar' }),
      Message.ClickedSaveTest(),
      Message.FailedSaveTest({ reason: 'disk full' }),
    )

    expect(failed.add).toEqual(AddState.Failed({ reason: 'disk full' }))
    expect(
      sent(
        failed,
        Message.GotAddDialogMessage({
          message: Dialog.Message.RequestedClose(),
        }),
      ).add,
    ).toEqual(AddState.Idle())
  })
})

describe('deleting a test', () => {
  test('ClickedDelete marks the test as deleting and issues DeleteTest', () => {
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

  test('ClickedDelete on a test already being deleted issues nothing', () => {
    const deleting = update(
      loadedModel([first]),
      Message.ClickedDelete({ id: 'first' }),
    )
    const again = update(deleting.model, Message.ClickedDelete({ id: 'first' }))

    expect(again.model).toBe(deleting.model)
    expect(again.commands).toBeUndefined()
  })

  test('FailedDeleteTest keeps the test, frees its button and says why', () => {
    const current = sent(
      loadedModel([first]),
      Message.ClickedDelete({ id: 'first' }),
      Message.FailedDeleteTest({ id: 'first', reason: 'disk full' }),
    )

    expect(current.deleting).toEqual([])
    expect(testsOfModel(current)).toEqual([first])
    expect(current.maybeDeleteFailure).toEqual(Option.some('disk full'))
  })

  test('the next delete drops the failure', () => {
    const current = sent(
      loadedModel([first]),
      Message.ClickedDelete({ id: 'first' }),
      Message.FailedDeleteTest({ id: 'first', reason: 'disk full' }),
      Message.ClickedDelete({ id: 'first' }),
    )

    expect(current.maybeDeleteFailure).toEqual(Option.none())
  })
})

describe('running the tests', () => {
  const urgentFirst = urgentCaseOf('urgent-first', 1)
  const areaLate = caseOf('area-late', 9)
  const areaEarly = caseOf('area-early', 3)
  const runOf = (
    test: ClassifierTest.TestCase,
    classifier: Classifier = area,
    attempt = 1,
  ) => RunTest({ classifier, test, attempt })
  const judgedOf = (test: ClassifierTest.TestCase, classifier: Classifier) =>
    ClassifierTest.judge(test, classifier, Option.some(salesAnswer))
  const runningModel = (
    tests: ReadonlyArray<ClassifierTest.TestCase>,
    pending: ReadonlyArray<string>,
    finished: ReadonlyArray<string>,
    runAttempt = 1,
  ): Model =>
    modifyFields(loadedModel(tests), {
      run: () => RunState.Running({ pending, finished }),
      runAttempt: () => runAttempt,
    })

  test('ClickedRunTests without tests issues nothing', () => {
    story(
      update,
      given(loadedModel([])),
      message(Message.ClickedRunTests()),
      model(current => {
        expect(current.run).toEqual(RunState.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('ClickedRunTests before the tests are loaded issues nothing', () => {
    story(
      update,
      given(freshModel()),
      message(Message.ClickedRunTests()),
      Command.expectNone(),
    )
    story(
      update,
      given(
        sent(freshModel(), Message.FailedLoadTests({ reason: 'disk full' })),
      ),
      message(Message.ClickedRunTests()),
      Command.expectNone(),
    )
  })

  test('ClickedRunTests starts with the first test of the table, by classifier and then by creation, and queues them all', () => {
    story(
      update,
      given(loadedModel([urgentFirst, areaLate, areaEarly])),
      message(Message.ClickedRunTests()),
      model(current => {
        expect(current.run).toEqual(
          RunState.Running({
            pending: ['area-early', 'area-late', 'urgent-first'],
            finished: [],
          }),
        )
        expect(current.runAttempt).toBe(1)
      }),
      Command.expectExact(runOf(areaEarly)),
      expectNoOutMessage(),
      Command.resolve(
        RunTest,
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(areaEarly, area),
        }),
      ),
      Command.expectExact(runOf(areaLate)),
      Command.resolve(
        RunTest,
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(areaLate, area),
        }),
      ),
      Command.expectExact(runOf(urgentFirst, urgent)),
      Command.resolve(
        RunTest,
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(urgentFirst, urgent),
        }),
      ),
      model(current => {
        expect(current.run).toEqual(RunState.Idle())
        expect(
          Array.map(testsOfModel(current), ({ maybeOutcome }) =>
            Option.isSome(maybeOutcome),
          ),
        ).toEqual([true, true, true])
      }),
      Command.expectNone(),
    )
  })

  test('each result moves the test from pending to finished and issues only the next one', () => {
    story(
      update,
      given(loadedModel([areaEarly, areaLate, urgentFirst])),
      message(Message.ClickedRunTests()),
      Command.expectExact(runOf(areaEarly)),
      Command.resolve(
        RunTest,
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(areaEarly, area),
        }),
      ),
      model(current => {
        expect(current.run).toEqual(
          RunState.Running({
            pending: ['area-late', 'urgent-first'],
            finished: ['area-early'],
          }),
        )
        expect(
          Array.map(testsOfModel(current), ({ id, maybeOutcome }) => [
            id,
            Option.isSome(maybeOutcome),
          ]),
        ).toEqual([
          ['area-early', true],
          ['area-late', false],
          ['urgent-first', false],
        ])
      }),
      Command.expectExact(runOf(areaLate)),
      Command.resolve(
        RunTest,
        Message.FailedRunTest({
          attempt: 1,
          failure: RunFailure.EngineUnavailable(),
        }),
      ),
    )
  })

  test('ClickedRunTests under a filter runs only what the table shows', () => {
    const urgentCase = urgentCaseOf('urgent-case', 5)

    story(
      update,
      given(
        loadedModel([first, second, urgentCase], both, Option.some('urgent')),
      ),
      message(Message.ClickedRunTests()),
      model(current => {
        expect(current.run).toEqual(
          RunState.Running({ pending: ['urgent-case'], finished: [] }),
        )
      }),
      Command.expectExact(runOf(urgentCase, urgent)),
      Command.resolve(
        RunTest,
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(urgentCase, urgent),
        }),
      ),
      model(current => {
        expect(current.run).toEqual(RunState.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('ClickedRunTests leaves out the tests of a classifier that is gone', () => {
    const orphan = caseOf('orphan', 1, { ...area, id: 'gone' })

    story(
      update,
      given(loadedModel([orphan, first])),
      message(Message.ClickedRunTests()),
      model(current => {
        expect(current.run).toEqual(
          RunState.Running({ pending: ['first'], finished: [] }),
        )
      }),
      Command.expectExact(runOf(first)),
      Command.resolve(
        RunTest,
        Message.CompletedRunTest({ attempt: 1, test: judgedOf(first, area) }),
      ),
    )
    expect(
      update(loadedModel([orphan]), Message.ClickedRunTests()).commands,
    ).toBeUndefined()
  })

  test('ClickedRunTests while running issues nothing more', () => {
    const running = update(loadedModel([first]), Message.ClickedRunTests())
    const again = update(running.model, Message.ClickedRunTests())

    expect(running.commands).toHaveLength(1)
    expect(again.model).toBe(running.model)
    expect(again.commands).toBeUndefined()
  })

  test('a test deleted mid-way is skipped for the next one', () => {
    const current = runningModel(
      [areaEarly, urgentFirst],
      ['area-early', 'area-late', 'urgent-first'],
      [],
    )

    story(
      update,
      given(current),
      message(
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(areaEarly, area),
        }),
      ),
      model(after => {
        expect(after.run).toEqual(
          RunState.Running({
            pending: ['urgent-first'],
            finished: ['area-early'],
          }),
        )
      }),
      Command.expectExact(runOf(urgentFirst, urgent)),
      Command.resolve(
        RunTest,
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(urgentFirst, urgent),
        }),
      ),
    )
  })

  test('a run whose remaining tests are all deleted is over', () => {
    const current = runningModel([areaEarly], ['area-early', 'area-late'], [])

    story(
      update,
      given(current),
      message(
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(areaEarly, area),
        }),
      ),
      model(after => {
        expect(after.run).toEqual(RunState.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('a filter change during the run does not stop it', () => {
    const filtered = receiveFilter(
      update(
        loadedModel([areaEarly, areaLate, urgentFirst]),
        Message.ClickedRunTests(),
      ).model,
      Option.some('urgent'),
    )

    story(
      update,
      given(filtered),
      model(current => {
        expect(current.run._tag).toBe('Running')
      }),
      message(
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(areaEarly, area),
        }),
      ),
      model(current => {
        expect(current.run).toEqual(
          RunState.Running({
            pending: ['area-late', 'urgent-first'],
            finished: ['area-early'],
          }),
        )
      }),
      Command.expectExact(runOf(areaLate)),
      Command.resolve(
        RunTest,
        Message.FailedRunTest({
          attempt: 1,
          failure: RunFailure.EngineUnavailable(),
        }),
      ),
    )
  })

  test('ClickedStopRun ends the run with no further Command and keeps the results', () => {
    const started = update(
      loadedModel([areaEarly, areaLate]),
      Message.ClickedRunTests(),
    )
    const answered = update(
      started.model,
      Message.CompletedRunTest({
        attempt: 1,
        test: judgedOf(areaEarly, area),
      }),
    )
    const stopped = update(answered.model, Message.ClickedStopRun())

    expect(answered.commands).toHaveLength(1)
    expect(answered.commands?.[0]).toMatchObject({
      name: 'RunTest',
      args: { test: areaLate, attempt: 1 },
    })
    expect(stopped.model.run).toEqual(RunState.Idle())
    expect(stopped.model.runAttempt).toBe(2)
    expect(stopped.commands).toBeUndefined()
    expect(
      Array.map(testsOfModel(stopped.model), ({ maybeOutcome }) =>
        Option.isSome(maybeOutcome),
      ),
    ).toEqual([true, false])
  })

  test('the result of a stopped run is kept but issues no Command', () => {
    const started = update(
      loadedModel([areaEarly, areaLate]),
      Message.ClickedRunTests(),
    )
    const stopped = update(started.model, Message.ClickedStopRun())
    const late = update(
      stopped.model,
      Message.CompletedRunTest({
        attempt: 1,
        test: judgedOf(areaEarly, area),
      }),
    )

    expect(late.commands).toBeUndefined()
    expect(late.model.run).toEqual(RunState.Idle())
    expect(
      Array.map(testsOfModel(late.model), ({ maybeOutcome }) =>
        Option.isSome(maybeOutcome),
      ),
    ).toEqual([true, false])
  })

  test('ClickedStopRun when nothing runs changes nothing', () => {
    const idle = loadedModel([first])

    story(
      update,
      given(idle),
      message(Message.ClickedStopRun()),
      model(current => {
        expect(current).toBe(idle)
      }),
      Command.expectNone(),
    )
  })

  test('a late result of an earlier attempt is kept but neither moves the new run nor issues a Command', () => {
    const current = runningModel(
      [areaEarly, areaLate],
      ['area-early', 'area-late'],
      [],
      3,
    )
    const result = update(
      current,
      Message.CompletedRunTest({
        attempt: 2,
        test: judgedOf(areaEarly, area),
      }),
    )

    expect(result.commands).toBeUndefined()
    expect(result.model.run).toEqual(
      RunState.Running({
        pending: ['area-early', 'area-late'],
        finished: [],
      }),
    )
    expect(
      Array.map(testsOfModel(result.model), ({ maybeOutcome }) =>
        Option.isSome(maybeOutcome),
      ),
    ).toEqual([true, false])
  })

  test('a result for a test other than the one it waits for is kept without moving on', () => {
    const current = runningModel(
      [areaEarly, areaLate],
      ['area-early', 'area-late'],
      [],
    )
    const result = update(
      current,
      Message.CompletedRunTest({
        attempt: 1,
        test: judgedOf(areaLate, area),
      }),
    )

    expect(result.commands).toBeUndefined()
    expect(result.model.run).toEqual(current.run)
    expect(
      Array.map(testsOfModel(result.model), ({ maybeOutcome }) =>
        Option.isSome(maybeOutcome),
      ),
    ).toEqual([false, true])
  })

  test('CompletedRunTest replaces the test by id and keeps the others, whatever the filter', () => {
    const added = caseOf('added', 3)
    const urgentCase = urgentCaseOf('urgent-case', 4)

    story(
      update,
      given(
        loadedModel(
          [first, second, added, urgentCase],
          both,
          Option.some('urgent'),
        ),
      ),
      message(Message.ClickedRunTests()),
      Command.resolve(
        RunTest,
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(urgentCase, urgent),
        }),
      ),
      model(current => {
        expect(current.run).toEqual(RunState.Idle())
        expect(idsOf(testsOfModel(current))).toEqual([
          'first',
          'second',
          'added',
          'urgent-case',
        ])
        expect(
          Array.map(testsOfModel(current), ({ maybeOutcome }) =>
            Option.isSome(maybeOutcome),
          ),
        ).toEqual([false, false, false, true])
      }),
    )
  })

  test.each([
    [RunFailure.ModelNotDownloaded({ modelId: DEFAULT_DECISION_MODEL_ID })],
    [RunFailure.EngineUnavailable()],
    [RunFailure.Other({ reason: 'out of memory' })],
  ])('a failed run keeps the failure and what finished: %j', failure => {
    story(
      update,
      given(loadedModel([areaEarly, areaLate])),
      message(Message.ClickedRunTests()),
      Command.expectExact(runOf(areaEarly)),
      Command.resolve(
        RunTest,
        Message.CompletedRunTest({
          attempt: 1,
          test: judgedOf(areaEarly, area),
        }),
      ),
      Command.expectExact(runOf(areaLate)),
      Command.resolve(RunTest, Message.FailedRunTest({ attempt: 1, failure })),
      model(current => {
        expect(current.run).toEqual(RunState.Failed({ failure }))
        expect(
          Array.map(testsOfModel(current), ({ maybeOutcome }) =>
            Option.isSome(maybeOutcome),
          ),
        ).toEqual([true, false])
      }),
      Command.expectNone(),
      message(Message.ClickedRunTests()),
      model(current => {
        expect(current.run).toEqual(
          RunState.Running({
            pending: ['area-early', 'area-late'],
            finished: [],
          }),
        )
        expect(current.runAttempt).toBe(2)
      }),
      Command.expectExact(runOf(judgedOf(areaEarly, area), area, 2)),
      Command.resolve(RunTest, Message.FailedRunTest({ attempt: 2, failure })),
    )
  })

  test('a failure of an earlier attempt or of a run that is over changes nothing', () => {
    const failure = RunFailure.EngineUnavailable()
    const running = runningModel([first], ['first'], [], 3)
    const idle = loadedModel([first])

    expect(
      update(running, Message.FailedRunTest({ attempt: 2, failure })).model,
    ).toBe(running)
    expect(
      update(idle, Message.FailedRunTest({ attempt: 0, failure })).model,
    ).toBe(idle)
  })
})

describe('Generate with AI', () => {
  const candidateOf = (
    index: number,
    text: string,
    label: string,
    isKept = true,
  ): Candidate => ({
    index,
    text,
    expected: Target.Label({ label }),
    isKept,
  })

  const firstCandidate = candidateOf(0, 'mandame la factura', 'contabilidad')

  const secondCandidate = candidateOf(1, 'no me abre la app', 'soporte')

  const thirdCandidate = candidateOf(2, 'cuánto cuesta el plan?', 'ventas')

  const candidates: ReadonlyArray<Candidate> = [
    firstCandidate,
    secondCandidate,
    thirdCandidate,
  ]

  const answers = ['contabilidad', 'soporte', 'ventas']

  const answered = (
    answer: string,
    messages: ReadonlyArray<string>,
    attempt = 1,
  ) => Message.CompletedGenerateAnswer({ attempt, answer, messages })

  const unanswered = (answer: string, failure: GenerateFailure, attempt = 1) =>
    Message.FailedGenerateAnswer({ attempt, answer, failure })

  const otherFailure = (reason: string) => GenerateFailure.Other({ reason })

  const repliesToAll: ReadonlyArray<Message> = [
    answered('contabilidad', ['mandame la factura']),
    answered('soporte', ['no me abre la app']),
    answered('ventas', ['cuánto cuesta el plan?']),
  ]

  const reviewOf = (
    reviewed: ReadonlyArray<Candidate>,
    failedAnswers: ReadonlyArray<string> = [],
  ) =>
    GenerateState.Reviewing({
      candidates: reviewed,
      failedAnswers,
      maybeFailure: Option.none(),
    })

  const checked = (...downloaded: ReadonlyArray<string>) =>
    Message.CompletedCheckLanguageModels({ downloaded })

  const opened = (
    current: Model = loadedModel([]),
    downloaded: ReadonlyArray<string> = [qwen],
  ): Model => sent(current, Message.ClickedGenerate(), checked(...downloaded))

  const writing = (): Model => sent(opened(), Message.ClickedStartGenerate())

  const reviewing = (): Model => sent(writing(), ...repliesToAll)

  const areaRequest = (
    answer: string,
    attempt = 1,
    overrides: Partial<Parameters<typeof GenerateAnswer>[0]> = {},
  ) =>
    GenerateAnswer({
      classifier: area,
      modelId: qwen,
      answer,
      business: '',
      count: 3,
      length: 'Medium',
      attempt,
      ...overrides,
    })

  test('ClickedGenerate opens the dialog, resets the state and looks for the language models', () => {
    story(
      update,
      given(
        sent(
          loadedModel([], both, Option.some('urgent')),
          Message.SelectedGenerateClassifier({ id: 'area' }),
        ),
      ),
      message(Message.ClickedGenerate()),
      model(current => {
        expect(current.languageModels).toEqual(LanguageModels.Checking())
        expect(current.generate).toEqual(GenerateState.Idle())
        expect(current.generateClassifierId).toBe('urgent')
        expect(current.perAnswer).toBe('3')
        expect(current.length).toBe('Medium')
      }),
      Command.expectHas(CheckLanguageModels()),
      Command.resolve(CheckLanguageModels, checked()),
      model(current => {
        expect(current.languageModels).toEqual(
          LanguageModels.Checked({ downloaded: [] }),
        )
        expect(current.generateDialog.isOpen).toBe(true)
      }),
      settledOpening,
    )
  })

  test('ClickedGenerate without a classifier does nothing', () => {
    story(
      update,
      given(loadedModel([], [])),
      message(Message.ClickedGenerate()),
      Command.expectNone(),
    )
  })

  test('the settings loaded fill the business and the language model chosen', () => {
    const current = opened(
      sent(
        loadedModel([]),
        Message.CompletedLoadSettings({
          business: 'una clínica dental',
          maybeGeneratorModelId: Option.some(gemma),
        }),
      ),
      [gemma, qwen],
    )

    expect(current.business).toBe('una clínica dental')
    expect(current.maybeGeneratorModelId).toEqual(Option.some(gemma))
  })

  test('UpdatedBusiness, ToggledOptions, UpdatedPerAnswer and SelectedLength change the form', () => {
    const current = sent(
      opened(),
      Message.UpdatedBusiness({ value: 'un taller mecánico' }),
      Message.ToggledOptions({ isOpen: true }),
      Message.UpdatedPerAnswer({ value: '5' }),
      Message.SelectedLength({ length: 'Long' }),
    )

    expect(current.business).toBe('un taller mecánico')
    expect(current.isOptionsOpen).toBe(true)
    expect(current.perAnswer).toBe('5')
    expect(current.length).toBe('Long')
  })

  test('the number of examples and their length are kept when the dialog opens again', () => {
    const reopened = sent(
      opened(),
      Message.UpdatedPerAnswer({ value: '5' }),
      Message.SelectedLength({ length: 'Short' }),
      dialogClosed,
      Message.ClickedGenerate(),
    )

    expect(reopened.perAnswer).toBe('5')
    expect(reopened.length).toBe('Short')
    expect(reopened.generate).toEqual(GenerateState.Idle())
  })

  test('SelectedGenerateClassifier changes the classifier and ignores an unknown one', () => {
    const picked = sent(
      opened(),
      Message.SelectedGenerateClassifier({ id: 'urgent' }),
    )

    expect(picked.generateClassifierId).toBe('urgent')
    expect(
      sent(picked, Message.SelectedGenerateClassifier({ id: 'gone' }))
        .generateClassifierId,
    ).toBe('urgent')
  })

  test('SelectedLanguageModel takes a downloaded one or no choice, and ignores another', () => {
    const picked = sent(
      opened(loadedModel([]), [gemma, qwen]),
      Message.SelectedLanguageModel({ maybeModelId: Option.some(qwen) }),
    )

    expect(picked.maybeGeneratorModelId).toEqual(Option.some(qwen))
    expect(
      sent(
        picked,
        Message.SelectedLanguageModel({
          maybeModelId: Option.some('some/other-model'),
        }),
      ).maybeGeneratorModelId,
    ).toEqual(Option.some(qwen))
    expect(
      sent(
        picked,
        Message.SelectedLanguageModel({ maybeModelId: Option.none() }),
      ).maybeGeneratorModelId,
    ).toEqual(Option.none())
  })

  test('ClickedStartGenerate writes the first answer with the classifier, the model found, the business, the count and the length', () => {
    const ready = sent(
      opened(),
      Message.SelectedGenerateClassifier({ id: 'urgent' }),
      Message.UpdatedBusiness({ value: 'una clínica dental' }),
      Message.UpdatedPerAnswer({ value: '2' }),
      Message.SelectedLength({ length: 'Short' }),
    )

    story(
      update,
      given(ready),
      message(Message.ClickedStartGenerate()),
      model(current => {
        expect(current.attempt).toBe(1)
        expect(current.generate).toEqual(
          GenerateState.Generating({
            modelId: qwen,
            classifier: urgent,
            business: 'una clínica dental',
            perAnswer: 2,
            length: 'Short',
            pending: ['yes', 'no'],
            total: 2,
            candidates: [],
            failedAnswers: [],
            maybeReason: Option.none(),
          }),
        )
      }),
      Command.expectExact(
        GenerateAnswer({
          classifier: urgent,
          modelId: qwen,
          answer: 'yes',
          business: 'una clínica dental',
          count: 2,
          length: 'Short',
          attempt: 1,
        }),
        SaveGeneratorSettings({
          description: 'una clínica dental',
          maybeModelId: Option.none(),
        }),
      ),
      Command.resolve(
        SaveGeneratorSettings,
        Message.CompletedSaveGeneratorSettings(),
      ),
      Command.resolve(GenerateAnswer, answered('yes', ['hoy mismo por favor'])),
      Command.expectHas(
        GenerateAnswer({
          classifier: urgent,
          modelId: qwen,
          answer: 'no',
          business: 'una clínica dental',
          count: 2,
          length: 'Short',
          attempt: 1,
        }),
      ),
      Command.resolve(
        GenerateAnswer,
        answered('no', ['cuando puedan está bien']),
      ),
      model(current => {
        expect(current.generate).toEqual(
          reviewOf([
            candidateOf(0, 'hoy mismo por favor', 'yes'),
            candidateOf(1, 'cuando puedan está bien', 'no'),
          ]),
        )
      }),
      Command.expectNone(),
    )
  })

  test('the answers are written one after the other, in the order the classifier lists them', () => {
    story(
      update,
      given(opened()),
      message(Message.ClickedStartGenerate()),
      Command.expectHas(areaRequest('contabilidad')),
      Command.resolveAll(
        [SaveGeneratorSettings, Message.CompletedSaveGeneratorSettings()],
        [GenerateAnswer, answered('contabilidad', ['mandame la factura'])],
      ),
      model(current => {
        expect(current.generate._tag).toBe('Generating')
      }),
      Command.expectExact(areaRequest('soporte')),
      Command.resolve(
        GenerateAnswer,
        answered('soporte', ['no me abre la app']),
      ),
      Command.expectExact(areaRequest('ventas')),
      Command.resolve(
        GenerateAnswer,
        answered('ventas', ['cuánto cuesta el plan?']),
      ),
      model(current => {
        expect(current.generate).toEqual(reviewOf(candidates))
      }),
      Command.expectNone(),
    )
  })

  test('while writing, the answers left and the candidates so far are in the state', () => {
    const second = sent(writing(), answered('contabilidad', ['a', 'b']))

    expect(second.generate).toMatchObject({
      _tag: 'Generating',
      pending: ['soporte', 'ventas'],
      total: 3,
      candidates: [
        candidateOf(0, 'a', 'contabilidad'),
        candidateOf(1, 'b', 'contabilidad'),
      ],
      failedAnswers: [],
    })
  })

  test('the candidates are numbered across the answers, and a text written twice is kept once', () => {
    const current = sent(
      writing(),
      answered('contabilidad', ['hola', 'factura', 'hola']),
      answered('soporte', ['factura', 'no abre']),
      answered('ventas', ['precio']),
    )

    expect(current.generate).toEqual(
      reviewOf([
        candidateOf(0, 'hola', 'contabilidad'),
        candidateOf(1, 'factura', 'contabilidad'),
        candidateOf(2, 'no abre', 'soporte'),
        candidateOf(3, 'precio', 'ventas'),
      ]),
    )
  })

  test('an answer that fails is noted and the others go on', () => {
    story(
      update,
      given(writing()),
      message(answered('contabilidad', ['mandame la factura'])),
      Command.expectExact(areaRequest('soporte')),
      Command.resolveAll(
        [SaveGeneratorSettings, Message.CompletedSaveGeneratorSettings()],
        [
          GenerateAnswer,
          unanswered('soporte', otherFailure('Missing key at ["message2"]')),
        ],
      ),
      model(current => {
        expect(current.generate).toMatchObject({
          _tag: 'Generating',
          pending: ['ventas'],
          failedAnswers: ['soporte'],
        })
      }),
      Command.expectExact(areaRequest('ventas')),
      Command.resolve(
        GenerateAnswer,
        answered('ventas', ['cuánto cuesta el plan?']),
      ),
      model(current => {
        expect(current.generate).toEqual(
          reviewOf(
            [
              firstCandidate,
              candidateOf(1, 'cuánto cuesta el plan?', 'ventas'),
            ],
            ['soporte'],
          ),
        )
      }),
    )
  })

  test('an answer that comes back with nothing usable counts as one that failed', () => {
    const current = sent(
      writing(),
      answered('contabilidad', ['mandame la factura']),
      answered('soporte', ['  ', '']),
      answered('ventas', ['cuánto cuesta el plan?']),
    )

    expect(current.generate).toEqual(
      reviewOf(
        [firstCandidate, candidateOf(1, 'cuánto cuesta el plan?', 'ventas')],
        ['soporte'],
      ),
    )
  })

  test('when every answer fails, the run fails with the last reason', () => {
    const current = sent(
      writing(),
      unanswered('contabilidad', otherFailure('first')),
      unanswered('soporte', otherFailure('second')),
      unanswered('ventas', otherFailure('last')),
    )

    expect(current.generate).toEqual(
      GenerateState.Failed({ failure: otherFailure('last') }),
    )
  })

  test('when every answer comes back empty, the run fails and says so', () => {
    const current = sent(
      writing(),
      answered('contabilidad', []),
      answered('soporte', []),
      answered('ventas', []),
    )

    expect(current.generate._tag).toBe('Failed')
  })

  test('the engine not running ends the run, whatever was written', () => {
    story(
      update,
      given(sent(writing(), answered('contabilidad', ['mandame la factura']))),
      message(unanswered('soporte', GenerateFailure.EngineUnavailable())),
      model(current => {
        expect(current.generate).toEqual(
          GenerateState.Failed({
            failure: GenerateFailure.EngineUnavailable(),
          }),
        )
      }),
      Command.expectNone(),
    )
  })

  test('a result for another attempt is dropped', () => {
    const running = writing()

    expect(sent(running, answered('contabilidad', ['late'], 0))).toBe(running)
    expect(sent(running, answered('contabilidad', ['early'], 2))).toBe(running)
    expect(
      sent(running, unanswered('contabilidad', otherFailure('late'), 0)),
    ).toBe(running)
    expect(
      update(running, answered('contabilidad', ['late'], 0)).commands,
    ).toBeUndefined()
  })

  test('a result for an answer that is not the one being written is dropped', () => {
    const running = writing()

    expect(sent(running, answered('ventas', ['out of order']))).toBe(running)
    expect(
      sent(running, unanswered('ventas', GenerateFailure.EngineUnavailable())),
    ).toBe(running)
  })

  test('Cancel stops the run: later results change nothing and ask for nothing more', () => {
    const closed = sent(writing(), dialogClosed)
    const late = update(
      closed,
      answered('contabilidad', ['mandame la factura']),
    )

    expect(closed.generate).toEqual(GenerateState.Idle())
    expect(late.model.generate).toEqual(GenerateState.Idle())
    expect(late.commands).toBeUndefined()
    expect(
      update(closed, unanswered('contabilidad', otherFailure('late'))).model
        .generate,
    ).toEqual(GenerateState.Idle())
  })

  test('a result of a run that was cancelled cannot join the next run', () => {
    const next = sent(
      writing(),
      dialogClosed,
      Message.ClickedGenerate(),
      checked(qwen),
      Message.ClickedStartGenerate(),
    )

    expect(next.attempt).toBe(2)
    expect(sent(next, answered('contabilidad', ['from the first run']))).toBe(
      next,
    )
    expect(
      sent(next, answered('contabilidad', ['from the second run'], 2)).generate,
    ).toMatchObject({
      pending: ['soporte', 'ventas'],
      candidates: [candidateOf(0, 'from the second run', 'contabilidad')],
    })
  })

  test('with no choice the best downloaded language model writes', () => {
    const current = update(
      opened(loadedModel([]), [qwen, gemma]),
      Message.ClickedStartGenerate(),
    )

    expect(current.model.generate).toMatchObject({
      _tag: 'Generating',
      modelId: gemma,
    })
  })

  test('the language model chosen writes, and is the one remembered', () => {
    const chosen = sent(
      opened(loadedModel([]), [gemma, qwen]),
      Message.SelectedLanguageModel({ maybeModelId: Option.some(qwen) }),
    )

    story(
      update,
      given(chosen),
      message(Message.ClickedStartGenerate()),
      model(current => {
        expect(current.generate).toMatchObject({
          _tag: 'Generating',
          modelId: qwen,
        })
      }),
      Command.expectHas(
        SaveGeneratorSettings({
          description: '',
          maybeModelId: Option.some(qwen),
        }),
      ),
      Command.resolveAll(
        [SaveGeneratorSettings, Message.CompletedSaveGeneratorSettings()],
        [GenerateAnswer, answered('contabilidad', ['a'])],
      ),
      Command.resolve(GenerateAnswer, answered('soporte', ['b'])),
      Command.resolve(GenerateAnswer, answered('ventas', ['c'])),
    )
  })

  test('a model chosen that is not downloaded any more falls back to the best one', () => {
    const current = sent(
      loadedModel([]),
      Message.CompletedLoadSettings({
        business: '',
        maybeGeneratorModelId: Option.some(gemma),
      }),
      Message.ClickedGenerate(),
      checked(qwen),
      Message.ClickedStartGenerate(),
    )

    expect(current.generate).toMatchObject({
      _tag: 'Generating',
      modelId: qwen,
    })
  })

  test('ClickedStartGenerate waits for a language model, a count that parses, and a state that is not under way', () => {
    const checking = sent(loadedModel([]), Message.ClickedGenerate())
    const none = opened(loadedModel([]), [])
    const zero = sent(opened(), Message.UpdatedPerAnswer({ value: '0' }))

    expect(
      update(checking, Message.ClickedStartGenerate()).commands,
    ).toBeUndefined()
    expect(
      update(none, Message.ClickedStartGenerate()).commands,
    ).toBeUndefined()
    expect(
      update(zero, Message.ClickedStartGenerate()).commands,
    ).toBeUndefined()
    expect(
      update(writing(), Message.ClickedStartGenerate()).commands,
    ).toBeUndefined()
  })

  test('the run keeps the settings it started with, whatever the form says after', () => {
    const current = sent(
      writing(),
      Message.UpdatedBusiness({ value: 'changed' }),
      Message.UpdatedPerAnswer({ value: '9' }),
      Message.SelectedLength({ length: 'Long' }),
      Message.SelectedGenerateClassifier({ id: 'urgent' }),
    )

    expect(current.generate).toMatchObject({
      business: '',
      perAnswer: 3,
      length: 'Medium',
      classifier: area,
    })

    story(
      update,
      given(current),
      message(answered('contabilidad', ['a'])),
      Command.expectExact(areaRequest('soporte')),
      Command.resolve(GenerateAnswer, answered('soporte', ['b'])),
      Command.expectExact(areaRequest('ventas')),
      Command.resolve(GenerateAnswer, answered('ventas', ['c'])),
    )
  })

  test('candidates arriving after the dialog closed are dropped', () => {
    const closed = sent(opened(), dialogClosed)

    expect(
      sent(closed, answered('contabilidad', ['mandame la factura'])).generate,
    ).toEqual(GenerateState.Idle())
  })

  test('a failure that ends the run is kept, and Try again starts over after a change of model', () => {
    const failed = sent(
      opened(loadedModel([]), [gemma, qwen]),
      Message.ClickedStartGenerate(),
      unanswered('contabilidad', GenerateFailure.EngineUnavailable()),
    )

    expect(failed.generate).toEqual(
      GenerateState.Failed({ failure: GenerateFailure.EngineUnavailable() }),
    )

    const changed = sent(
      failed,
      Message.SelectedLanguageModel({ maybeModelId: Option.some(qwen) }),
      Message.SelectedGenerateClassifier({ id: 'urgent' }),
    )

    expect(changed.generateClassifierId).toBe('urgent')
    expect(
      update(changed, Message.ClickedStartGenerate()).model.generate,
    ).toMatchObject({ _tag: 'Generating', modelId: qwen, classifier: urgent })
  })

  test('ToggledCandidate keeps and drops one candidate', () => {
    const dropped = sent(
      reviewing(),
      Message.ToggledCandidate({ index: 1, isKept: false }),
    )

    expect(dropped.generate).toEqual(
      reviewOf([
        firstCandidate,
        { ...secondCandidate, isKept: false },
        thirdCandidate,
      ]),
    )
    expect(
      sent(dropped, Message.ToggledCandidate({ index: 1, isKept: true }))
        .generate,
    ).toEqual(reviewOf(candidates))
  })

  test('Clear drops every candidate and Select all keeps them again', () => {
    const none = sent(reviewing(), Message.ClickedClearCandidates())

    expect(none.generate).toEqual(
      reviewOf(candidates.map(each => ({ ...each, isKept: false }))),
    )
    expect(sent(none, Message.ClickedSelectAllCandidates()).generate).toEqual(
      reviewOf(candidates),
    )
  })

  test('the review ignores toggling outside it', () => {
    const setup = opened()

    expect(sent(setup, Message.ClickedSelectAllCandidates())).toBe(setup)
    expect(
      sent(setup, Message.ToggledCandidate({ index: 0, isKept: true })),
    ).toBe(setup)
  })

  test('Try again from the review writes everything again, as a new attempt', () => {
    const edited = sent(
      reviewing(),
      Message.ToggledCandidate({ index: 0, isKept: false }),
    )

    story(
      update,
      given(edited),
      message(Message.ClickedStartGenerate()),
      model(current => {
        expect(current.attempt).toBe(2)
        expect(current.generate).toMatchObject({
          _tag: 'Generating',
          pending: answers,
          total: 3,
          candidates: [],
          failedAnswers: [],
        })
      }),
      Command.expectHas(areaRequest('contabilidad', 2)),
      Command.resolveAll(
        [SaveGeneratorSettings, Message.CompletedSaveGeneratorSettings()],
        [GenerateAnswer, answered('contabilidad', ['a'], 2)],
      ),
      Command.resolve(GenerateAnswer, answered('soporte', ['b'], 2)),
      Command.resolve(GenerateAnswer, answered('ventas', [], 2)),
      model(current => {
        expect(current.generate).toEqual(
          reviewOf(
            [
              candidateOf(0, 'a', 'contabilidad'),
              candidateOf(1, 'b', 'soporte'),
            ],
            ['ventas'],
          ),
        )
      }),
    )
  })

  test('ClickedAddGenerated saves the kept candidates for the classifier chosen, then adds the tests and closes the dialog', () => {
    const generated = ClassifierTest.make({
      id: 'generated',
      classifierId: area.id,
      text: 'no me abre la app',
      context: '',
      expected: Target.Label({ label: 'soporte' }),
      source: 'Generated',
      createdAt: 9,
    })
    const kept = sent(
      reviewing(),
      Message.ToggledCandidate({ index: 0, isKept: false }),
      Message.ToggledCandidate({ index: 2, isKept: false }),
    )

    story(
      update,
      given(sent(reviewing(), Message.ClickedClearCandidates())),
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
          candidates: [
            { ...firstCandidate, isKept: false },
            secondCandidate,
            { ...thirdCandidate, isKept: false },
          ],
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

  test('a failed save goes back to the review and says why, keeping the answers that failed', () => {
    const partial = sent(
      writing(),
      answered('contabilidad', ['mandame la factura']),
      unanswered('soporte', otherFailure('too long')),
      answered('ventas', ['cuánto cuesta el plan?']),
      Message.ClickedAddGenerated(),
      Message.FailedSaveGenerated({ reason: 'disk full' }),
    )

    expect(partial.generate).toEqual(
      GenerateState.Reviewing({
        candidates: [
          firstCandidate,
          candidateOf(1, 'cuánto cuesta el plan?', 'ventas'),
        ],
        failedAnswers: ['soporte'],
        maybeFailure: Option.some('disk full'),
      }),
    )
  })

  test('while adding, nothing in the review changes', () => {
    const adding = sent(reviewing(), Message.ClickedAddGenerated())

    expect(
      sent(adding, Message.ToggledCandidate({ index: 1, isKept: false })),
    ).toBe(adding)
    expect(sent(adding, Message.ClickedClearCandidates())).toBe(adding)
    expect(
      update(adding, Message.ClickedStartGenerate()).commands,
    ).toBeUndefined()
    expect(
      update(adding, Message.ClickedAddGenerated()).commands,
    ).toBeUndefined()
  })

  test('CompletedSaveGeneratorSettings changes nothing', () => {
    const current = opened()

    story(
      update,
      given(current),
      message(Message.CompletedSaveGeneratorSettings()),
      model(after => {
        expect(after).toBe(current)
      }),
      Command.expectNone(),
    )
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
    tests: Effect.fail(new ClassificationStoreError({ reason })),
    testsOf: () => Effect.fail(new ClassificationStoreError({ reason })),
    saveTests: () => Effect.fail(new ClassificationStoreError({ reason })),
    deleteTest: () => Effect.fail(new ClassificationStoreError({ reason })),
  },
})

const NOT_OPEN = 'The database is not open yet.'

const withoutDatabase = Effect.provideService(
  Database._tag,
  Ref.makeUnsafe(Option.none()),
)

describe('LoadTests', () => {
  test('reads the tests of every classifier', async () => {
    const urgentCase = urgentCaseOf('urgent-case', 3)
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.classification.saveTests([first, second, urgentCase])

        return yield* withDatabase(LoadTests().effect, database)
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedLoadTests')
    if (result._tag !== 'CompletedLoadTests') {
      return
    }
    expect(Array.sort(idsOf(result.tests), Order.String)).toEqual([
      'first',
      'second',
      'urgent-case',
    ])
  })

  test('says the database is not open without one', async () => {
    const result = await Effect.runPromise(
      LoadTests().effect.pipe(withoutDatabase),
    )

    expect(result).toEqual(Message.FailedLoadTests({ reason: NOT_OPEN }))
  })

  test('fails with the reason the store gives', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* withDatabase(
          LoadTests().effect,
          withFailingStore(database, 'disk full'),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(Message.FailedLoadTests({ reason: 'disk full' }))
  })
})

describe('LoadSettings', () => {
  test('reads the business and the language model the settings remember', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.settings.save(
          withGeneratorModel(
            withBusinessDescription(DEFAULTS, 'una clínica dental'),
            Option.some(qwen),
          ),
        )

        return yield* withDatabase(LoadSettings().effect, database)
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.CompletedLoadSettings({
        business: 'una clínica dental',
        maybeGeneratorModelId: Option.some(qwen),
      }),
    )
  })

  test('reads the defaults from a browser that saved nothing', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* withDatabase(LoadSettings().effect, database)
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.CompletedLoadSettings({
        business: '',
        maybeGeneratorModelId: Option.none(),
      }),
    )
  })

  test('reads the defaults without a database', async () => {
    const result = await Effect.runPromise(
      LoadSettings().effect.pipe(withoutDatabase),
    )

    expect(result).toEqual(
      Message.CompletedLoadSettings({
        business: '',
        maybeGeneratorModelId: Option.none(),
      }),
    )
  })
})

describe('SaveTest', () => {
  const draft = {
    classifierId: 'area',
    text: '  Quiero comprar  ',
    context: 'Lucía: hola',
    targetKey: 'label:ventas',
  }

  test('stores a typed test under a fresh id with the target and the clock', async () => {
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

  test('stores a test under the classifier it was written for', async () => {
    const { result } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        const outcome = yield* withDatabase(
          SaveTest({
            classifier: urgent,
            draft: { ...draft, classifierId: 'urgent', targetKey: 'label:no' },
          }).effect,
          database,
        )

        return { result: outcome }
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedSaveTest')
    expect(
      result._tag === 'CompletedSaveTest' ? result.test.classifierId : '',
    ).toBe('urgent')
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
      SaveTest({ classifier: area, draft }).effect.pipe(withoutDatabase),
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
  test('forgets the test', async () => {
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
      DeleteTest({ id: 'first' }).effect.pipe(withoutDatabase),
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

const MODEL_FILE = 'onnx/model_q4f16.onnx'

const cachedFileOf = (modelId: string): CachedFile => ({
  modelId,
  url: `https://huggingface.co/${modelId}/resolve/main/${MODEL_FILE}`,
  file: MODEL_FILE,
  size: 1_000,
})

const kevFile = cachedFileOf(DEFAULT_DECISION_MODEL_ID)

const withEngine = (maybeEngine: Option.Option<Engine>) =>
  Effect.provideService(Engine._tag, Ref.makeUnsafe(maybeEngine))

describe('RunTest', () => {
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

  const areaCase = (id: string, text: string, createdAt: number) =>
    ClassifierTest.make({
      id,
      classifierId: area.id,
      text,
      context: '',
      expected: Target.Label({ label: 'ventas' }),
      source: 'Typed',
      createdAt,
    })

  const decided = (probabilities: ReadonlyArray<number>) => ({
    probabilities: [probabilities],
    inputTokens: 10,
    stateTokens: 8,
    stateTruncated: false,
  })

  const run = (
    classifier: Classifier,
    test: ClassifierTest.TestCase,
    maybeEngine: Option.Option<Engine>,
    database: TestDatabase,
    attempt = 1,
  ) =>
    RunTest({ classifier, test, attempt }).effect.pipe(
      withEngine(maybeEngine),
      effect => withDatabase(effect, database),
    )

  test('says the engine is not running when there is none', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* run(
          urgent,
          urgentCase('only', 'Hoy', 1),
          Option.none(),
          database,
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedRunTest({
        attempt: 1,
        failure: RunFailure.EngineUnavailable(),
      }),
    )
  })

  test('says the decision model is not downloaded when its files are not cached', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        const { engine } = yield* makeEngine({}, [])

        return yield* run(
          urgent,
          urgentCase('only', 'Hoy', 1),
          Option.some(engine),
          database,
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedRunTest({
        attempt: 1,
        failure: RunFailure.ModelNotDownloaded({
          modelId: DEFAULT_DECISION_MODEL_ID,
        }),
      }),
    )
  })

  test('judges the test against its classifier, tags the result with the attempt, and stores it', async () => {
    const test = urgentCase('says-yes', 'Necesito una respuesta hoy', 1)
    const other = areaCase('sells', 'Quiero comprar', 2)
    const { result, requests, stored } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.classification.saveTests([test, other])
        const { fake, engine } = yield* makeEngine(
          { decide: () => decided([0.2, 0.8]) },
          [kevFile],
        )
        const outcome = yield* run(
          urgent,
          test,
          Option.some(engine),
          database,
          7,
        )

        return {
          result: outcome,
          requests: yield* Ref.get(fake.requests),
          stored: yield* database.classification.tests,
        }
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedRunTest')
    if (result._tag !== 'CompletedRunTest') {
      return
    }
    expect(result.attempt).toBe(7)
    expect(result.test.id).toBe('says-yes')
    expect(result.test.maybeOutcome).toEqual(
      Option.some(
        ClassifierTest.Outcome.Passed({
          version: urgent.version,
          answer: Answer.YesNo({ probability: 0.8 }),
        }),
      ),
    )
    expect(
      Array.filter(requests, request => request._tag === 'Decide'),
    ).toHaveLength(1)
    expect(
      Array.filterMap(requests, request =>
        request._tag === 'Decide'
          ? Result.succeed(request.request.state)
          : Result.failVoid,
      )[0],
    ).toContain('Necesito una respuesta hoy')
    expect(
      Array.map(
        Array.filter(stored, ({ id }) => id === 'says-yes'),
        ({ maybeOutcome }) => Option.isSome(maybeOutcome),
      ),
    ).toEqual([true])
    expect(
      Array.map(
        Array.filter(stored, ({ id }) => id === 'sells'),
        ({ maybeOutcome }) => Option.isSome(maybeOutcome),
      ),
    ).toEqual([false])
  })

  test('marks the test errored when the model cannot decide, and stores it', async () => {
    const test = urgentCase('breaks', 'boom', 1)
    const { result, stored } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.classification.saveTests([test])
        const { engine } = yield* makeEngine(
          {
            decide: () =>
              transformersError('UnsupportedInput', { detail: 'too long' }),
          },
          [kevFile],
        )
        const outcome = yield* run(urgent, test, Option.some(engine), database)

        return {
          result: outcome,
          stored: yield* database.classification.tests,
        }
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedRunTest')
    expect(
      result._tag === 'CompletedRunTest'
        ? Option.map(result.test.maybeOutcome, outcome => outcome._tag)
        : Option.none(),
    ).toEqual(Option.some('Errored'))
    expect(
      Array.map(stored, ({ maybeOutcome }) =>
        Option.map(maybeOutcome, outcome => outcome._tag),
      ),
    ).toEqual([Option.some('Errored')])
  })

  test('scores a classifier that is off as it is now', async () => {
    const off: Classifier = modifyFields(urgent, { isEnabled: () => false })
    const { result, requests } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        const { fake, engine } = yield* makeEngine(
          { decide: () => decided([0.2, 0.8]) },
          [kevFile],
        )
        const outcome = yield* run(
          off,
          urgentCase('only', 'Hoy', 1),
          Option.some(engine),
          database,
        )

        return { result: outcome, requests: yield* Ref.get(fake.requests) }
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedRunTest')
    expect(
      Array.filter(requests, request => request._tag === 'Decide'),
    ).toHaveLength(1)
    expect(
      result._tag === 'CompletedRunTest' ? result.test.maybeOutcome : undefined,
    ).toEqual(
      Option.some(
        ClassifierTest.Outcome.Passed({
          version: off.version,
          answer: Answer.YesNo({ probability: 0.8 }),
        }),
      ),
    )
  })

  test('runs on the decision model the settings name', async () => {
    const other = cachedFileOf('onnx-community/kev-1.7b-ONNX')
    const { result, models } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.settings.save(
          withDecisionModel(DEFAULTS, 'onnx-community/kev-1.7b-ONNX'),
        )
        const { fake, engine } = yield* makeEngine(
          { decide: () => decided([0.2, 0.8]) },
          [other],
        )
        const outcome = yield* run(
          urgent,
          urgentCase('only', 'Hoy', 1),
          Option.some(engine),
          database,
        )

        const requests = yield* Ref.get(fake.requests)

        return {
          result: outcome,
          models: Array.filterMap(requests, request =>
            request._tag === 'Decide'
              ? Result.succeed(request.request.model.modelId)
              : Result.failVoid,
          ),
        }
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedRunTest')
    expect(models).toEqual(['onnx-community/kev-1.7b-ONNX'])
  })

  test('says the database is not open without one when the scoring is done', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { engine } = yield* makeEngine(
          { decide: () => decided([0.2, 0.8]) },
          [kevFile],
        )

        return yield* RunTest({
          classifier: urgent,
          test: urgentCase('only', 'Hoy', 1),
          attempt: 1,
        }).effect.pipe(withEngine(Option.some(engine)), withoutDatabase)
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedRunTest({
        attempt: 1,
        failure: RunFailure.Other({ reason: NOT_OPEN }),
      }),
    )
  })
})

describe('the Generate Commands', () => {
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

  const qwenFile = cachedFileOf(qwen)

  const gemmaFile = cachedFileOf(gemma)

  test('CheckLanguageModels lists the downloaded language models, best first, or none', async () => {
    const {
      both: bothFound,
      onlyQwen,
      missing,
      noEngine,
    } = await Effect.runPromise(
      Effect.gen(function* () {
        const { engine: full } = yield* makeEngine({}, [qwenFile, gemmaFile])
        const { engine: partial } = yield* makeEngine({}, [qwenFile])
        const { engine: empty } = yield* makeEngine({}, [])

        return {
          both: yield* CheckLanguageModels().effect.pipe(
            withEngine(Option.some(full)),
          ),
          onlyQwen: yield* CheckLanguageModels().effect.pipe(
            withEngine(Option.some(partial)),
          ),
          missing: yield* CheckLanguageModels().effect.pipe(
            withEngine(Option.some(empty)),
          ),
          noEngine: yield* CheckLanguageModels().effect.pipe(
            withEngine(Option.none()),
          ),
        }
      }).pipe(Effect.scoped),
    )

    expect(bothFound).toEqual(
      Message.CompletedCheckLanguageModels({ downloaded: [gemma, qwen] }),
    )
    expect(onlyQwen).toEqual(
      Message.CompletedCheckLanguageModels({ downloaded: [qwen] }),
    )
    expect(missing).toEqual(
      Message.CompletedCheckLanguageModels({ downloaded: [] }),
    )
    expect(noEngine).toEqual(
      Message.CompletedCheckLanguageModels({ downloaded: [] }),
    )
  })

  const generateRequestOf = <A extends { readonly _tag: string }>(
    requests: ReadonlyArray<A>,
  ): A | undefined => requests.find(request => request._tag === 'Generate')

  test('GenerateAnswer briefs the model for one answer and reads the messages back in key order', async () => {
    const reply = JSON.stringify({
      message2: 'se me cayó el empaste',
      message1: ' Hola, cuánto sale una limpieza? ',
    })
    const { result, requests } = await Effect.runPromise(
      Effect.gen(function* () {
        const { fake, engine } = yield* makeEngine(
          { generate: () => [reply] },
          [qwenFile],
        )
        const outcome = yield* GenerateAnswer({
          classifier: area,
          modelId: qwen,
          answer: 'ventas',
          business: 'una clínica dental',
          count: 2,
          length: 'Short',
          attempt: 4,
        }).effect.pipe(withEngine(Option.some(engine)))

        return { result: outcome, requests: yield* Ref.get(fake.requests) }
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.CompletedGenerateAnswer({
        attempt: 4,
        answer: 'ventas',
        messages: [
          ' Hola, cuánto sale una limpieza? ',
          'se me cayó el empaste',
        ],
      }),
    )
    const generate = generateRequestOf(requests)
    expect(generate?._tag).toBe('Generate')
    const prompt = JSON.stringify(
      generate?._tag === 'Generate' ? generate.request.messages : [],
    )
    expect(prompt).toContain('una clínica dental')
    expect(prompt).toContain('Write 2 different messages')
    expect(prompt).toContain('the answer \\"ventas\\"')
    expect(prompt).toContain('under 15 words')
    expect(prompt).toContain(area.question)
  })

  test('GenerateAnswer samples with room for the whole reply and asks for exactly count messages', async () => {
    const { requests } = await Effect.runPromise(
      Effect.gen(function* () {
        const { fake, engine } = yield* makeEngine(
          {
            generate: () => [
              JSON.stringify({ message1: 'a', message2: 'b', message3: 'c' }),
            ],
          },
          [qwenFile],
        )
        yield* GenerateAnswer({
          classifier: area,
          modelId: qwen,
          answer: 'soporte',
          business: '',
          count: 3,
          length: 'Long',
          attempt: 1,
        }).effect.pipe(withEngine(Option.some(engine)))

        return { requests: yield* Ref.get(fake.requests) }
      }).pipe(Effect.scoped),
    )

    const generate = generateRequestOf(requests)
    if (generate?._tag !== 'Generate') {
      throw new Error('no generate request')
    }
    expect(generate.request.options).toMatchObject({
      doSample: true,
      temperature: 0.8,
      topP: 0.95,
      repetitionPenalty: 1.1,
      maxNewTokens: TestGeneration.maxTokensFor(3, 'Long'),
    })
    expect(generate.request.template).toMatchObject({ enableThinking: false })
    expect(generate.request.responseFormat).toMatchObject({
      type: 'json_schema',
      schema: {
        type: 'object',
        required: ['message1', 'message2', 'message3'],
      },
    })
    expect(JSON.stringify(generate.request.messages)).not.toContain(
      'The business',
    )
  })

  test('GenerateAnswer reports a reply that does not fill every message', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { engine } = yield* makeEngine(
          { generate: () => [JSON.stringify({ message1: 'only one' })] },
          [qwenFile],
        )

        return yield* GenerateAnswer({
          classifier: area,
          modelId: qwen,
          answer: 'ventas',
          business: '',
          count: 2,
          length: 'Medium',
          attempt: 7,
        }).effect.pipe(withEngine(Option.some(engine)))
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('FailedGenerateAnswer')
    expect(result).toMatchObject({
      attempt: 7,
      answer: 'ventas',
      failure: { _tag: 'Other' },
    })
  })

  test('GenerateAnswer says the engine is not running without one', async () => {
    const result = await Effect.runPromise(
      GenerateAnswer({
        classifier: area,
        modelId: qwen,
        answer: 'ventas',
        business: '',
        count: 2,
        length: 'Medium',
        attempt: 3,
      }).effect.pipe(withEngine(Option.none())),
    )

    expect(result).toEqual(
      Message.FailedGenerateAnswer({
        attempt: 3,
        answer: 'ventas',
        failure: GenerateFailure.EngineUnavailable(),
      }),
    )
  })

  test('GenerateAnswer reports a model that fails', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { engine } = yield* makeEngine(
          {
            generate: () =>
              transformersError('UnsupportedInput', { detail: 'too long' }),
          },
          [qwenFile],
        )

        return yield* GenerateAnswer({
          classifier: area,
          modelId: qwen,
          answer: 'ventas',
          business: '',
          count: 2,
          length: 'Medium',
          attempt: 1,
        }).effect.pipe(withEngine(Option.some(engine)))
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('FailedGenerateAnswer')
    expect(
      result._tag === 'FailedGenerateAnswer' ? result.failure._tag : '',
    ).toBe('Other')
  })

  test('GenerateAnswer reports an answer the classifier does not list', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { engine } = yield* makeEngine({}, [qwenFile])

        return yield* GenerateAnswer({
          classifier: area,
          modelId: qwen,
          answer: 'gone',
          business: '',
          count: 2,
          length: 'Medium',
          attempt: 1,
        }).effect.pipe(withEngine(Option.some(engine)))
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('FailedGenerateAnswer')
  })

  test('SaveGeneratorSettings remembers the business and the model, and keeps the decision model', async () => {
    const { result, saved } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.settings.save(
          withDecisionModel(DEFAULTS, 'onnx-community/kev-1.7b-ONNX'),
        )
        const outcome = yield* withDatabase(
          SaveGeneratorSettings({
            description: '  una clínica dental ',
            maybeModelId: Option.some(qwen),
          }).effect,
          database,
        )

        return {
          result: outcome,
          saved: yield* SubscriptionRef.get(database.settings.settings),
        }
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(Message.CompletedSaveGeneratorSettings())
    expect(businessDescription(saved)).toBe('una clínica dental')
    expect(maybeGeneratorModelId(saved)).toEqual(Option.some(qwen))
    expect(decisionModelId(saved)).toBe('onnx-community/kev-1.7b-ONNX')
  })

  test('SaveGeneratorSettings forgets the model when the choice goes back to automatic', async () => {
    const saved = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.settings.save(
          withGeneratorModel(DEFAULTS, Option.some(qwen)),
        )
        yield* withDatabase(
          SaveGeneratorSettings({
            description: '',
            maybeModelId: Option.none(),
          }).effect,
          database,
        )

        return yield* SubscriptionRef.get(database.settings.settings)
      }).pipe(Effect.scoped),
    )

    expect(maybeGeneratorModelId(saved)).toEqual(Option.none())
  })

  test('SaveGeneratorSettings writes nothing when neither changed', async () => {
    const writes = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        const counter = yield* Ref.make(0)
        yield* database.settings.save(
          withGeneratorModel(
            withBusinessDescription(DEFAULTS, 'una clínica dental'),
            Option.some(qwen),
          ),
        )
        const counted: TestDatabase = {
          ...database,
          settings: {
            ...database.settings,
            save: settings =>
              Ref.update(counter, count => count + 1).pipe(
                Effect.andThen(database.settings.save(settings)),
              ),
          },
        }
        yield* withDatabase(
          SaveGeneratorSettings({
            description: ' una clínica dental ',
            maybeModelId: Option.some(qwen),
          }).effect,
          counted,
        )
        yield* withDatabase(
          SaveGeneratorSettings({
            description: 'otro negocio',
            maybeModelId: Option.some(qwen),
          }).effect,
          counted,
        )

        return yield* Ref.get(counter)
      }).pipe(Effect.scoped),
    )

    expect(writes).toBe(1)
  })

  test('SaveGeneratorSettings only costs the memory when the write fails or there is no database', async () => {
    const { failed, noDatabase } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        const breaking: TestDatabase = {
          ...database,
          settings: {
            ...database.settings,
            save: () => Effect.die('disk full'),
          },
        }
        const args = {
          description: 'una clínica dental',
          maybeModelId: Option.none<string>(),
        }

        return {
          failed: yield* withDatabase(
            SaveGeneratorSettings(args).effect,
            breaking,
          ),
          noDatabase:
            yield* SaveGeneratorSettings(args).effect.pipe(withoutDatabase),
        }
      }).pipe(Effect.scoped),
    )

    expect(failed).toEqual(Message.CompletedSaveGeneratorSettings())
    expect(noDatabase).toEqual(Message.CompletedSaveGeneratorSettings())
  })

  test('SaveGenerated stores the kept candidates as generated tests of the classifier', async () => {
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
      }).effect.pipe(withoutDatabase),
    )

    expect(result).toEqual(Message.FailedSaveGenerated({ reason: NOT_OPEN }))
  })
})
