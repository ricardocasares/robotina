import { Array, Option } from 'effect'
import {
  Command,
  type Locator,
  Mount,
  all,
  change,
  click,
  expect,
  expectAll,
  given,
  nth,
  role,
  scene,
  selector,
  text,
  type as typeInto,
  withViewInputs,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import { FakeClient } from '@robotina/ai-transformers/testing'
import { Animation, Dialog } from '@robotina/ui'

import { EngineState } from '../../ai/engine'
import { FIXTURE_CLASSIFIERS } from '../../classification/fixture'
import { DEFAULT_DECISION_MODEL_ID } from '../../domain/appSettings'
import type { Classifier } from '../../domain/classifier'
import * as ClassifierColor from '../../domain/classifierColor'
import { Target } from '../../domain/classifierFilter'
import * as ClassifierTest from '../../domain/classifierTest'
import { Answer } from '../../domain/verdict'
import {
  CheckLanguageModels,
  DeleteTest,
  GenerateAnswer,
  GenerateFailure,
  LoadTests,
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
  view,
} from './tests'

const MODELS_HREF = '/settings/models/decision'

const READY = EngineState.Ready({ runtime: FakeClient.defaultRuntime })

const findFixture = (id: string): Classifier =>
  Option.getOrThrow(
    Array.findFirst(FIXTURE_CLASSIFIERS, each => each.id === id),
  )

const area = findFixture('area')

const urgent = findFixture('urgent')

const both: ReadonlyArray<Classifier> = [area, urgent]

const gemma = 'onnx-community/gemma-4-E2B-it-ONNX'

const qwen = 'onnx-community/Qwen3-0.6B-ONNX'

const sceneView = withViewInputs(view, { engine: READY })

const caseOf = (
  id: string,
  createdAt: number,
  context = '',
): ClassifierTest.TestCase =>
  ClassifierTest.make({
    id,
    classifierId: area.id,
    text: `message ${id}`,
    context,
    expected: Target.Label({ label: 'ventas' }),
    source: 'Typed',
    createdAt,
  })

const urgentCaseOf = (id: string, createdAt: number) =>
  ClassifierTest.make({
    id,
    classifierId: urgent.id,
    text: `message ${id}`,
    context: '',
    expected: Target.Label({ label: 'yes' }),
    source: 'Typed',
    createdAt,
  })

const passedAnswer = Answer.Choice({
  label: 'ventas',
  probabilities: { contabilidad: 0.1, soporte: 0.2, ventas: 0.7 },
  confidence: 0.4,
})

const failedAnswer = Answer.Choice({
  label: 'soporte',
  probabilities: { contabilidad: 0.1, soporte: 0.71, ventas: 0.19 },
  confidence: 0.5,
})

const initialModel = (
  classifiers: ReadonlyArray<Classifier> = both,
  maybeFilter: Option.Option<string> = Option.none(),
): Model => init(classifiers, maybeFilter).model

const loadedModel = (
  tests: ReadonlyArray<ClassifierTest.TestCase>,
  classifiers: ReadonlyArray<Classifier> = both,
  maybeFilter: Option.Option<string> = Option.none(),
): Model =>
  update(
    initialModel(classifiers, maybeFilter),
    Message.CompletedLoadTests({ tests }),
  ).model

const judged = (
  id: string,
  createdAt: number,
  answer: Answer,
): ClassifierTest.TestCase =>
  ClassifierTest.judge(caseOf(id, createdAt), area, Option.some(answer))

const everyOutcome = (): ReadonlyArray<ClassifierTest.TestCase> => [
  judged('passed', 1, passedAnswer),
  judged('failed', 2, failedAnswer),
  ClassifierTest.judge(caseOf('unanswered', 3), area, Option.none()),
  ClassifierTest.markErrored(caseOf('errored', 4), area, 'out of memory'),
  caseOf('fresh', 5),
]

const run = (label: string) => role('button', { name: label })
const anyRun = role('button', { name: /^(Run \d+ tests?|Running)/ })
const addTest = role('button', { name: 'Add a test' })
const generate = role('button', { name: 'Generate with AI' })
const remove = all.role('button', { name: 'Delete test' })
const rows = all.role('row')
const link = (name: string) => role('link', { name })

const rowAt = (index: number): Locator => nth(rows, index)

describe('the page', () => {
  test('says what it is for', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      expect(role('heading', { name: 'Run tests' })).toExist(),
      expect(
        text(
          'Examples with the answer you expect. Run them to see if your classifiers still get them right.',
        ),
      ).toExist(),
    )
  })

  test('uses none of the words the person does not know', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel(everyOutcome())),
      expect(text(/verdict/i)).not.toExist(),
      expect(text(/score/i)).not.toExist(),
      expect(text(/pending/i)).not.toExist(),
    )
  })
})

describe('without a classifier', () => {
  test('asks for one first and links to defining it', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([], [])),
      expect(text('Define a classifier first')).toExist(),
      expect(link('Define a classifier')).toHaveAttr(
        'href',
        '/classifiers/new',
      ),
      expect(addTest).not.toExist(),
      expect(generate).not.toExist(),
      expect(anyRun).not.toExist(),
      expectAll(rows).toHaveCount(0),
      expect(role('navigation')).not.toExist(),
    )
  })
})

describe('loading the tests', () => {
  test('shows a skeleton and nothing to run while the tests load', () => {
    scene(
      { update, view: sceneView() },
      given(initialModel()),
      expect(role('status', { name: 'Loading the tests' })).toExist(),
      expect(anyRun).not.toExist(),
      expectAll(rows).toHaveCount(0),
      expect(text('No tests yet')).not.toExist(),
    )
  })

  test('a failed load says why and Try again loads the tests again', () => {
    scene(
      { update, view: sceneView() },
      given(
        update(initialModel(), Message.FailedLoadTests({ reason: 'disk full' }))
          .model,
      ),
      expect(text('The tests could not be read')).toExist(),
      expect(text('disk full')).toExist(),
      click(role('button', { name: 'Try again' })),
      expect(role('status', { name: 'Loading the tests' })).toExist(),
      Command.resolve(LoadTests, Message.CompletedLoadTests({ tests: [] })),
      expect(text('The tests could not be read')).not.toExist(),
      expect(text('No tests yet')).toExist(),
    )
  })
})

describe('without tests', () => {
  test('invites an example with the two ways to get one, and has nothing to run', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      expect(text('No tests yet')).toExist(),
      expect(text('Use as test example')).toExist(),
      expect(addTest).toBeEnabled(),
      expect(generate).toBeEnabled(),
      expectAll(rows).toHaveCount(0),
      expect(anyRun).not.toExist(),
      expect(text(/pass/)).not.toExist(),
    )
  })

  test('under a filter it names the classifier', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)], both, Option.some('urgent'))),
      expect(text('No tests for Urgente yet')).toExist(),
      expectAll(rows).toHaveCount(0),
      expect(addTest).toExist(),
      expect(generate).toExist(),
    )
  })

  test('with the engine not ready, Generate is off and the page says so', () => {
    scene(
      { update, view: sceneView({ engine: EngineState.Starting() }) },
      given(loadedModel([])),
      expect(addTest).toBeEnabled(),
      expect(generate).toBeDisabled(),
      expect(text('The engine is starting.')).toExist(),
    )
  })
})

describe('the filter', () => {
  test('is left out for a single classifier', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)], [area])),
      expect(link('All')).not.toExist(),
      expect(link('Área')).not.toExist(),
      expectAll(rows).toHaveCount(2),
    )
  })

  test('links to every classifier and to all of them, with All current', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      expect(link('All')).toHaveAttr('href', '/classifiers/tests'),
      expect(link('Área')).toHaveAttr(
        'href',
        '/classifiers/tests?classifier=area',
      ),
      expect(link('Urgente')).toHaveAttr(
        'href',
        '/classifiers/tests?classifier=urgent',
      ),
      expect(link('All')).toHaveAttr('aria-current', 'page'),
      expect(link('Área')).not.toHaveAttr('aria-current'),
      expect(link('Urgente')).not.toHaveAttr('aria-current'),
    )
  })

  test('marks the classifier it shows as current', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)], both, Option.some('area'))),
      expect(link('Área')).toHaveAttr('aria-current', 'page'),
      expect(link('All')).not.toHaveAttr('aria-current'),
      expect(link('Urgente')).not.toHaveAttr('aria-current'),
    )
  })

  test('a filter that names no classifier reads as All', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)], both, Option.some('gone'))),
      expect(link('All')).toHaveAttr('aria-current', 'page'),
      expect(rowAt(1)).toContainText('message first'),
    )
  })

  test('shows only the tests of the classifier, without the Classifier column', () => {
    scene(
      { update, view: sceneView() },
      given(
        loadedModel(
          [caseOf('first', 1), urgentCaseOf('urgent-one', 2)],
          both,
          Option.some('urgent'),
        ),
      ),
      expectAll(rows).toHaveCount(2),
      expect(rowAt(1)).toContainText('message urgent-one'),
      expect(text('message first')).not.toExist(),
      expect(role('columnheader', { name: 'Classifier' })).not.toExist(),
    )
  })

  test('follows the route when the parent gives it another filter', () => {
    scene(
      { update, view: sceneView() },
      given(
        receiveFilter(
          loadedModel([caseOf('first', 1), urgentCaseOf('urgent-one', 2)]),
          Option.some('area'),
        ),
      ),
      expectAll(rows).toHaveCount(2),
      expect(rowAt(1)).toContainText('message first'),
      expect(link('Área')).toHaveAttr('aria-current', 'page'),
    )
    scene(
      { update, view: sceneView() },
      given(
        receiveFilter(
          loadedModel(
            [caseOf('first', 1), urgentCaseOf('urgent-one', 2)],
            both,
            Option.some('area'),
          ),
          Option.none(),
        ),
      ),
      expectAll(rows).toHaveCount(3),
    )
  })

  test('follows the list when a classifier is added or removed', () => {
    scene(
      { update, view: sceneView() },
      given(
        receiveClassifiers(loadedModel([caseOf('first', 1)], [area]), both),
      ),
      expect(link('Urgente')).toExist(),
    )
    scene(
      { update, view: sceneView() },
      given(
        receiveClassifiers(
          loadedModel([caseOf('first', 1), urgentCaseOf('urgent-one', 2)]),
          [area],
        ),
      ),
      expect(link('All')).not.toExist(),
      expectAll(rows).toHaveCount(2),
      expect(text('message urgent-one')).not.toExist(),
    )
  })
})

describe('the table', () => {
  test('lists a row per test with its message and the answer expected', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1), caseOf('second', 2)])),
      expect(role('columnheader', { name: 'Message' })).toExist(),
      expect(role('columnheader', { name: 'Classifier' })).toExist(),
      expect(role('columnheader', { name: 'Should answer' })).toExist(),
      expect(role('columnheader', { name: 'Result' })).toExist(),
      expectAll(rows).toHaveCount(3),
      expect(rowAt(1)).toContainText('message first'),
      expect(rowAt(1)).toContainText('Área'),
      expect(rowAt(1)).toContainText('ventas'),
      expect(rowAt(2)).toContainText('message second'),
      expectAll(remove).toHaveCount(2),
    )
  })

  test('shows the answer expected as a badge in the answer’s own colour', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1), urgentCaseOf('urgent-one', 2)])),
      expect(within(rowAt(1), text('ventas'))).toHaveAttr('data-tint', ''),
      expect(within(rowAt(1), text('ventas'))).toHaveStyle(
        '--tint-hue',
        `${ClassifierColor.answerHue(area, 'ventas')}`,
      ),
      expect(within(rowAt(2), text('yes'))).toHaveStyle(
        '--tint-hue',
        `${ClassifierColor.answerHue(urgent, 'yes')}`,
      ),
    )
  })

  test('keeps a classifier’s tests together, by classifier name and then oldest first', () => {
    scene(
      { update, view: sceneView() },
      given(
        loadedModel([
          urgentCaseOf('urgent-early', 1),
          caseOf('area-late', 9),
          caseOf('area-early', 3),
        ]),
      ),
      expect(rowAt(1)).toContainText('message area-early'),
      expect(rowAt(2)).toContainText('message area-late'),
      expect(rowAt(3)).toContainText('message urgent-early'),
      expect(rowAt(3)).toContainText('Urgente'),
    )
  })

  test('a level expected reads with "or above"', () => {
    const atLeast = ClassifierTest.make({
      id: 'level',
      classifierId: area.id,
      text: 'message level',
      context: '',
      expected: Target.AtLeast({ level: 'medium' }),
      source: 'Typed',
      createdAt: 1,
    })

    scene(
      { update, view: sceneView() },
      given(loadedModel([atLeast])),
      expect(rowAt(1)).toContainText('medium or above'),
    )
  })

  test('says each result in plain words', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel(everyOutcome())),
      expect(rowAt(1)).toContainText('70%'),
      expect(rowAt(2)).toContainText('Answered soporte · 71%'),
      expect(rowAt(3)).toContainText('No answer'),
      expect(rowAt(4)).toContainText('out of memory'),
      expect(rowAt(5)).toContainText('Not run yet'),
    )
  })

  test('says how the tests stand once some have run', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel(everyOutcome())),
      expect(text('1 of 5 pass · 1 not run')).toExist(),
    )
  })

  test('says the tests have not run before any run', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1), caseOf('second', 2)])),
      expect(text('2 tests · not run yet')).toExist(),
    )
  })

  test('the summary counts what the filter shows', () => {
    scene(
      { update, view: sceneView() },
      given(
        loadedModel(
          [judged('passed', 1, passedAnswer), urgentCaseOf('urgent-one', 2)],
          both,
          Option.some('area'),
        ),
      ),
      expect(text('1 of 1 pass')).toExist(),
    )
    scene(
      { update, view: sceneView() },
      given(
        loadedModel(
          [judged('passed', 1, passedAnswer), urgentCaseOf('urgent-one', 2)],
          both,
          Option.some('urgent'),
        ),
      ),
      expect(text('1 test · not run yet')).toExist(),
    )
  })

  test('a test with earlier messages shows a marker', () => {
    scene(
      { update, view: sceneView() },
      given(
        loadedModel([caseOf('first', 1, 'Lucía: hola'), caseOf('second', 2)]),
      ),
      expectAll(all.role('img', { name: 'With earlier messages' })).toHaveCount(
        1,
      ),
      expect(role('img', { name: 'With earlier messages' })).toHaveAttr(
        'title',
        'With earlier messages',
      ),
    )
  })

  test('a saved edit to a question makes its results read as not run', () => {
    const edited: Classifier = modifyFields(area, { version: () => 2 })

    scene(
      { update, view: sceneView() },
      given(receiveClassifiers(loadedModel(everyOutcome()), [edited, urgent])),
      expect(text('5 tests · not run yet')).toExist(),
      expect(text('70%')).not.toExist(),
      expect(text('Answered soporte · 71%')).not.toExist(),
      expect(rowAt(1)).toContainText('Not run yet'),
      expect(rowAt(5)).toContainText('Not run yet'),
    )
  })

  test('a test of a classifier that is gone is not shown', () => {
    const orphan = ClassifierTest.make({
      id: 'orphan',
      classifierId: 'gone',
      text: 'message orphan',
      context: '',
      expected: Target.Label({ label: 'ventas' }),
      source: 'Typed',
      createdAt: 1,
    })

    scene(
      { update, view: sceneView() },
      given(loadedModel([orphan, caseOf('first', 1)])),
      expectAll(rows).toHaveCount(2),
      expect(text('message orphan')).not.toExist(),
    )
  })
})

describe('running the tests', () => {
  const stop = role('button', { name: 'Stop' })
  const progress = role('progressbar')

  const done = (id: string, createdAt: number, answer: Answer): Message =>
    Message.CompletedRunTest({
      attempt: 1,
      test: judged(id, createdAt, answer),
    })

  test('says how many it will run, runs them one by one, and shows each result as it arrives', () => {
    const cases = [caseOf('first', 1), caseOf('second', 2), caseOf('third', 3)]

    scene(
      { update, view: sceneView() },
      given(loadedModel(cases)),
      expect(run('Run 3 tests')).toBeEnabled(),
      expect(stop).not.toExist(),
      expect(progress).not.toExist(),
      click(run('Run 3 tests')),
      expect(run('Running 3 tests…')).toBeDisabled(),
      Command.expectExact(
        RunTest({ classifier: area, test: caseOf('first', 1), attempt: 1 }),
      ),
      expect(text('Getting started…')).toExist(),
      expect(text('0 of 3')).toExist(),
      expect(progress).toHaveAttr('aria-valuenow', '0'),
      expect(stop).toBeEnabled(),
      expect(rowAt(1)).toContainText('Answering…'),
      expect(rowAt(2)).toContainText('Waiting'),
      expect(rowAt(3)).toContainText('Waiting'),
      Command.resolve(RunTest, done('first', 1, passedAnswer)),
      expect(rowAt(1)).toContainText('70%'),
      expect(rowAt(2)).toContainText('Answering…'),
      expect(rowAt(3)).toContainText('Waiting'),
      expect(text('1 of 1 pass so far')).toExist(),
      expect(text('1 of 3')).toExist(),
      expect(progress).toHaveAttr('aria-valuenow', '1'),
      expect(run('Running 3 tests…')).toBeDisabled(),
      Command.expectExact(
        RunTest({ classifier: area, test: caseOf('second', 2), attempt: 1 }),
      ),
      Command.resolve(RunTest, done('second', 2, failedAnswer)),
      expect(rowAt(2)).toContainText('Answered soporte · 71%'),
      expect(rowAt(3)).toContainText('Answering…'),
      expect(text('1 of 2 pass so far')).toExist(),
      expect(text('2 of 3')).toExist(),
      Command.resolve(RunTest, done('third', 3, passedAnswer)),
      expect(run('Run 3 tests')).toBeEnabled(),
      expect(stop).not.toExist(),
      expect(progress).not.toExist(),
      expect(text('2 of 3 pass')).toExist(),
      expect(rowAt(3)).toContainText('70%'),
      expectAll(all.text('Waiting')).toHaveCount(0),
    )
  })

  test('an earlier result does not show on a row that waits for the new one', () => {
    scene(
      { update, view: sceneView() },
      given(
        loadedModel([
          judged('first', 1, passedAnswer),
          judged('second', 2, failedAnswer),
        ]),
      ),
      expect(rowAt(1)).toContainText('70%'),
      expect(rowAt(2)).toContainText('Answered soporte · 71%'),
      click(run('Run 2 tests')),
      expect(rowAt(1)).toContainText('Answering…'),
      expect(rowAt(1)).not.toContainText('70%'),
      expect(rowAt(2)).toContainText('Waiting'),
      expect(rowAt(2)).not.toContainText('71%'),
      expect(text('Getting started…')).toExist(),
      Command.resolve(RunTest, done('first', 1, failedAnswer)),
      Command.resolve(RunTest, done('second', 2, passedAnswer)),
    )
  })

  test('says "Run 1 test" and "Running 1 test…" for one', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      expect(run('Run 1 test')).toBeEnabled(),
      click(run('Run 1 test')),
      expect(run('Running 1 test…')).toBeDisabled(),
      expect(text('0 of 1')).toExist(),
      Command.resolve(RunTest, done('first', 1, passedAnswer)),
      expect(run('Run 1 test')).toBeEnabled(),
    )
  })

  test('runs what the filter shows and counts only that', () => {
    const cases = [
      caseOf('first', 1),
      caseOf('second', 2),
      urgentCaseOf('urgent-one', 3),
    ]

    scene(
      { update, view: sceneView() },
      given(loadedModel(cases, both, Option.some('urgent'))),
      expect(run('Run 1 test')).toBeEnabled(),
      click(run('Run 1 test')),
      Command.expectExact(
        RunTest({
          classifier: urgent,
          test: urgentCaseOf('urgent-one', 3),
          attempt: 1,
        }),
      ),
      Command.resolve(
        RunTest,
        Message.CompletedRunTest({
          attempt: 1,
          test: ClassifierTest.judge(
            urgentCaseOf('urgent-one', 3),
            urgent,
            Option.some(Answer.YesNo({ probability: 0.9 })),
          ),
        }),
      ),
    )
    scene(
      { update, view: sceneView() },
      given(loadedModel(cases)),
      expect(run('Run 3 tests')).toBeEnabled(),
      click(run('Run 3 tests')),
      Command.expectExact(
        RunTest({ classifier: area, test: caseOf('first', 1), attempt: 1 }),
      ),
      Command.resolve(
        RunTest,
        Message.FailedRunTest({
          attempt: 1,
          failure: RunFailure.EngineUnavailable(),
        }),
      ),
    )
  })

  test('Stop ends the run, keeps what finished, and is only there while running', () => {
    const midway = modifyFields(
      loadedModel([judged('first', 1, passedAnswer), caseOf('second', 2)]),
      {
        run: () =>
          RunState.Running({ pending: ['second'], finished: ['first'] }),
        runAttempt: () => 1,
      },
    )

    scene(
      { update, view: sceneView() },
      given(midway),
      expect(stop).toBeEnabled(),
      expect(rowAt(2)).toContainText('Answering…'),
      click(stop),
      expect(stop).not.toExist(),
      expect(progress).not.toExist(),
      expect(run('Run 2 tests')).toBeEnabled(),
      expect(rowAt(1)).toContainText('70%'),
      expect(rowAt(2)).toContainText('Not run yet'),
      expect(rowAt(2)).not.toContainText('Answering…'),
      expect(text('1 of 2 pass · 1 not run')).toExist(),
    )
  })

  test('the delete buttons wait for the run', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1), caseOf('second', 2)])),
      expect(nth(remove, 0)).toBeEnabled(),
      click(run('Run 2 tests')),
      expect(nth(remove, 0)).toBeDisabled(),
      expect(nth(remove, 1)).toBeDisabled(),
      Command.resolve(RunTest, done('first', 1, passedAnswer)),
      expect(nth(remove, 1)).toBeDisabled(),
      Command.resolve(RunTest, done('second', 2, passedAnswer)),
      expect(nth(remove, 0)).toBeEnabled(),
    )
  })

  test('is off while the engine is starting or not running, and says so', () => {
    scene(
      { update, view: sceneView({ engine: EngineState.Starting() }) },
      given(loadedModel([caseOf('first', 1)])),
      expect(run('Run 1 test')).toBeDisabled(),
      expect(text('The engine is starting.')).toExist(),
    )
    scene(
      {
        update,
        view: sceneView({
          engine: EngineState.Failed({ reason: 'no worker' }),
        }),
      },
      given(loadedModel([caseOf('first', 1)])),
      expect(run('Run 1 test')).toBeDisabled(),
      expect(text('The engine is not running.')).toExist(),
    )
  })

  test('is quiet about the engine when it is ready', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      expect(text('The engine is starting.')).not.toExist(),
      expect(text('The engine is not running.')).not.toExist(),
    )
  })

  test('is off while a test is being deleted', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      click(nth(remove, 0)),
      expect(run('Run 1 test')).toBeDisabled(),
      Command.resolve(DeleteTest, Message.CompletedDeleteTest({ id: 'first' })),
    )
  })

  test('without the decision model downloaded, links to the Models page', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      click(run('Run 1 test')),
      Command.resolve(
        RunTest,
        Message.FailedRunTest({
          attempt: 1,
          failure: RunFailure.ModelNotDownloaded({
            modelId: DEFAULT_DECISION_MODEL_ID,
          }),
        }),
      ),
      expect(text('kev 0.6B is not downloaded')).toExist(),
      expect(link('Download kev 0.6B')).toHaveAttr('href', MODELS_HREF),
      expect(run('Run 1 test')).toBeEnabled(),
      expect(stop).not.toExist(),
      expect(rowAt(1)).not.toContainText('Answering…'),
    )
  })

  test('says the engine is not running when the run finds none', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      click(run('Run 1 test')),
      Command.resolve(
        RunTest,
        Message.FailedRunTest({
          attempt: 1,
          failure: RunFailure.EngineUnavailable(),
        }),
      ),
      expect(text('The engine is not running')).toExist(),
    )
  })

  test('shows the reason of any other failure', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      click(run('Run 1 test')),
      Command.resolve(
        RunTest,
        Message.FailedRunTest({
          attempt: 1,
          failure: RunFailure.Other({ reason: 'out of memory' }),
        }),
      ),
      expect(text('The tests could not run')).toExist(),
      expect(text('out of memory')).toExist(),
    )
  })

  test('a failure keeps what finished before it', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1), caseOf('second', 2)])),
      click(run('Run 2 tests')),
      Command.resolve(RunTest, done('first', 1, passedAnswer)),
      Command.resolve(
        RunTest,
        Message.FailedRunTest({
          attempt: 1,
          failure: RunFailure.Other({ reason: 'out of memory' }),
        }),
      ),
      expect(text('out of memory')).toExist(),
      expect(rowAt(1)).toContainText('70%'),
      expect(rowAt(2)).toContainText('Not run yet'),
      expect(stop).not.toExist(),
    )
  })
})

describe('deleting a test', () => {
  test('the delete button asks to delete the test and shows a spinner meanwhile', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1), caseOf('second', 2)])),
      click(nth(remove, 0)),
      expect(nth(remove, 0)).toBeDisabled(),
      expect(nth(remove, 1)).toBeEnabled(),
      expect(role('status', { name: 'Deleting' })).toExist(),
      Command.resolve(DeleteTest, Message.CompletedDeleteTest({ id: 'first' })),
      expectAll(rows).toHaveCount(2),
      expect(rowAt(1)).toContainText('message second'),
      expectAll(remove).toHaveCount(1),
    )
  })

  test('a failed delete keeps the test and says why', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      click(nth(remove, 0)),
      Command.resolve(
        DeleteTest,
        Message.FailedDeleteTest({ id: 'first', reason: 'disk full' }),
      ),
      expect(text('The test could not be deleted')).toExist(),
      expect(text('disk full')).toExist(),
      expect(rowAt(1)).toContainText('message first'),
      expect(nth(remove, 0)).toBeEnabled(),
    )
  })
})

// THE DIALOGS

const shown = () =>
  Command.resolve(Dialog.ShowDialog, Dialog.Message.SucceededShowDialog())
const acquired = () =>
  Mount.resolve(
    Dialog.AcquireResources,
    Dialog.Message.SucceededAcquireResources(),
  )
const paintedAfterOpening = () =>
  Command.resolveAll(
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
    [
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation: 1 }),
    ],
  )
const settledAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation }),
  )
const paintedAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation }),
  )
const closed = () =>
  Command.resolve(Dialog.CloseDialog, Dialog.Message.CompletedCloseDialog())
const released = () => Mount.expectEnded(Dialog.AcquireResources)
const closeDialog = () =>
  [paintedAt(2), settledAt(2), closed(), released()] as const

const openFrom = (button: Locator) =>
  [
    click(button),
    shown(),
    acquired(),
    paintedAfterOpening(),
    settledAt(1),
  ] as const

describe('Add a test', () => {
  const dialogPanel = selector('#classifier-add-test-dialog-panel')
  const save = within(dialogPanel, role('button', { name: 'Add test' }))
  const cancel = within(dialogPanel, role('button', { name: 'Cancel' }))
  const classifier = role('combobox', { name: 'Classifier' })
  const message = role('textbox', { name: 'Message' })
  const earlier = role('textbox', { name: 'Earlier messages, one per line' })
  const expected = role('combobox', { name: 'Should answer' })
  const open = () => openFrom(addTest)

  test('opens a dialog, and Cancel closes it', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      expect(dialogPanel).not.toExist(),
      ...open(),
      expect(role('heading', { name: 'Add a test' })).toExist(),
      expect(
        text('A message and the answer the classifier should give for it.'),
      ).toExist(),
      click(cancel),
      ...closeDialog(),
      expect(dialogPanel).not.toExist(),
    )
  })

  test('starts on the first classifier by name with its first answer', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...open(),
      expect(classifier).toHaveValue('area'),
      expectAll(all.selector('#classifier-test-classifier option')).toHaveCount(
        2,
      ),
      expect(message).toHaveValue(''),
      expect(expected).toHaveValue('label:contabilidad'),
    )
  })

  test('starts on the classifier of the filter', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([], both, Option.some('urgent'))),
      ...open(),
      expect(classifier).toHaveValue('urgent'),
      expect(expected).toHaveValue('label:yes'),
    )
  })

  test('the answers follow the classifier chosen', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...open(),
      expectAll(all.selector('#classifier-test-expected option')).toHaveCount(
        3,
      ),
      change(expected, 'label:ventas'),
      expect(expected).toHaveValue('label:ventas'),
      change(classifier, 'urgent'),
      expect(classifier).toHaveValue('urgent'),
      expectAll(all.selector('#classifier-test-expected option')).toHaveCount(
        2,
      ),
      expect(expected).toHaveValue('label:yes'),
    )
  })

  test('Add test is off until there is a message, and says why', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...open(),
      expect(save).toBeDisabled(),
      expect(text('Write the message to add the test.')).toExist(),
      typeInto(message, 'Quiero comprar'),
      expect(message).toHaveValue('Quiero comprar'),
      expect(save).toBeEnabled(),
      expect(text('Write the message to add the test.')).not.toExist(),
      typeInto(message, '   '),
      expect(save).toBeDisabled(),
      expect(text('Write the message to add the test.')).toExist(),
    )
  })

  test('the earlier messages sit in a disclosure that opens', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...open(),
      expect(selector('[inert] #classifier-test-context-text')).toExist(),
      click(role('button', { name: 'Earlier messages' })),
      expect(selector('[inert] #classifier-test-context-text')).not.toExist(),
      typeInto(earlier, 'Lucía: hola'),
      expect(earlier).toHaveValue('Lucía: hola'),
    )
  })

  test('saving keeps the message with its classifier and answer, closes the dialog and shows the test', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      ...open(),
      change(classifier, 'urgent'),
      typeInto(message, 'Necesito turno hoy'),
      click(save),
      expect(save).toBeDisabled(),
      expect(role('status', { name: 'Adding' })).toExist(),
      Command.expectHas(
        SaveTest({
          classifier: urgent,
          draft: {
            classifierId: 'urgent',
            text: 'Necesito turno hoy',
            context: '',
            targetKey: 'label:yes',
          },
        }),
      ),
      Command.resolve(
        SaveTest,
        Message.CompletedSaveTest({ test: urgentCaseOf('second', 2) }),
      ),
      ...closeDialog(),
      expect(dialogPanel).not.toExist(),
      expectAll(rows).toHaveCount(3),
      expect(rowAt(2)).toContainText('message second'),
      expect(rowAt(2)).toContainText('Urgente'),
    )
  })

  test('a failed save stays in the dialog, says why and keeps the message', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...open(),
      typeInto(message, 'Quiero comprar'),
      click(save),
      Command.resolve(
        SaveTest,
        Message.FailedSaveTest({ reason: 'disk full' }),
      ),
      expect(text('The test could not be saved')).toExist(),
      expect(text('disk full')).toExist(),
      expect(message).toHaveValue('Quiero comprar'),
      expect(save).toBeEnabled(),
    )
  })
})

describe('Generate with AI', () => {
  const dialogPanel = selector('#classifier-generate-dialog-panel')
  const start = within(dialogPanel, role('button', { name: 'Generate' }))
  const tryAgain = within(dialogPanel, role('button', { name: 'Try again' }))
  const classifier = role('combobox', { name: 'Classifier' })
  const business = role('textbox', { name: 'About your business (optional)' })
  const languageModel = role('combobox', { name: 'Language model' })
  const perAnswer = role('spinbutton', { name: 'Examples per answer' })
  const length = role('combobox', { name: 'Message length' })
  const options = (label: string) => role('button', { name: label })

  const gemmaOptions = 'Options: Gemma 4 E2B, 3 per answer, a few sentences'
  const qwenOptions = 'Options: Qwen3 0.6B, 3 per answer, a few sentences'

  const answered = (
    answer: string,
    messages: ReadonlyArray<string>,
    attempt = 1,
  ) =>
    Command.resolve(
      GenerateAnswer,
      Message.CompletedGenerateAnswer({ attempt, answer, messages }),
    )

  const unanswered = (answer: string, failure: GenerateFailure, attempt = 1) =>
    Command.resolve(
      GenerateAnswer,
      Message.FailedGenerateAnswer({ attempt, answer, failure }),
    )

  const writtenAll = (attempt = 1) =>
    [
      answered('contabilidad', ['mandame la factura'], attempt),
      answered('soporte', ['no me abre la app'], attempt),
      answered('ventas', ['cuánto cuesta el plan?'], attempt),
    ] as const

  const request = (
    answer: string,
    overrides: Partial<Parameters<typeof GenerateAnswer>[0]> = {},
  ) =>
    GenerateAnswer({
      classifier: area,
      modelId: qwen,
      answer,
      business: '',
      count: 3,
      length: 'Medium',
      attempt: 1,
      ...overrides,
    })

  const found = (...downloaded: ReadonlyArray<string>) =>
    Command.resolve(
      CheckLanguageModels,
      Message.CompletedCheckLanguageModels({ downloaded }),
    )

  const remembered = (
    description: string,
    maybeGeneratorModelId: Option.Option<string>,
  ): Model =>
    update(
      loadedModel([]),
      Message.CompletedLoadSettings({
        business: description,
        maybeGeneratorModelId,
      }),
    ).model

  const savedSettings = () =>
    Command.resolve(
      SaveGeneratorSettings,
      Message.CompletedSaveGeneratorSettings(),
    )

  test('is off while the engine is not ready, and the page says so', () => {
    scene(
      { update, view: sceneView({ engine: EngineState.Starting() }) },
      given(loadedModel([caseOf('first', 1)])),
      expect(generate).toBeDisabled(),
      expect(text('The engine is starting.')).toExist(),
    )
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      expect(generate).toBeEnabled(),
    )
  })

  test('opens a dialog that looks for a language model, then names what it will write with', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      expect(dialogPanel).not.toExist(),
      ...openFrom(generate),
      expect(role('heading', { name: 'Generate with AI' })).toExist(),
      expect(text('Looking for a language model…')).toExist(),
      expect(start).toBeDisabled(),
      found(qwen),
      expect(text('Looking for a language model…')).not.toExist(),
      expect(options(qwenOptions)).toExist(),
      expect(start).toBeEnabled(),
    )
  })

  test('starts on the classifier of the filter, with the business the settings remember', () => {
    scene(
      { update, view: sceneView() },
      given(
        update(
          loadedModel([], both, Option.some('urgent')),
          Message.CompletedLoadSettings({
            business: 'una clínica dental',
            maybeGeneratorModelId: Option.none(),
          }),
        ).model,
      ),
      ...openFrom(generate),
      found(qwen),
      expect(classifier).toHaveValue('urgent'),
      click(options(qwenOptions)),
      expect(business).toHaveValue('una clínica dental'),
    )
  })

  test('the business is optional, sits inside the options, and says what it is for', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(qwen),
      expect(text('Your business')).not.toExist(),
      expect(selector('[inert] #classifier-generate-business')).toExist(),
      click(options(qwenOptions)),
      expect(selector('[inert] #classifier-generate-business')).not.toExist(),
      expect(business).toHaveValue(''),
      expect(
        text(
          'Robotina already knows your question and its answers. Add this only if you want the examples to sound like your customers, for example a dental clinic whose patients write in Spanish.',
        ),
      ).toExist(),
    )
  })

  test('the options sit in a disclosure that names the model, the count and the length', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(gemma, qwen),
      expect(options(gemmaOptions)).toExist(),
      expect(selector('[inert] #classifier-generate-per-answer')).toExist(),
      click(options(gemmaOptions)),
      expect(selector('[inert] #classifier-generate-per-answer')).not.toExist(),
      expect(perAnswer).toHaveValue('3'),
      expect(length).toHaveValue('Medium'),
      expect(languageModel).toHaveValue(''),
      expect(text('Automatic (Gemma 4 E2B)')).toExist(),
      expect(link('Get more language models')).toHaveAttr(
        'href',
        '/settings/models/language',
      ),
      typeInto(perAnswer, '5'),
      expect(
        options('Options: Gemma 4 E2B, 5 per answer, a few sentences'),
      ).toExist(),
    )
  })

  test('the message length offers short, a few sentences and a paragraph, and the label follows the choice', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(qwen),
      click(options(qwenOptions)),
      expectAll(all.selector('#classifier-generate-length option')).toHaveCount(
        3,
      ),
      expect(text('A paragraph')).toExist(),
      change(length, 'Long'),
      expect(length).toHaveValue('Long'),
      expect(
        options('Options: Qwen3 0.6B, 3 per answer, a paragraph'),
      ).toExist(),
      change(length, 'Short'),
      expect(options('Options: Qwen3 0.6B, 3 per answer, short')).toExist(),
    )
  })

  test('the language model picker offers the downloaded ones and the label follows the choice', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(gemma, qwen),
      click(options(gemmaOptions)),
      expectAll(
        all.selector('#classifier-generate-language-model option'),
      ).toHaveCount(3),
      change(languageModel, qwen),
      expect(languageModel).toHaveValue(qwen),
      expect(options(qwenOptions)).toExist(),
      change(languageModel, ''),
      expect(options(gemmaOptions)).toExist(),
    )
  })

  test('shows the language model remembered in the settings', () => {
    scene(
      { update, view: sceneView() },
      given(remembered('', Option.some(qwen))),
      ...openFrom(generate),
      found(gemma, qwen),
      expect(options(qwenOptions)).toExist(),
      click(options(qwenOptions)),
      expect(languageModel).toHaveValue(qwen),
    )
  })

  test('a remembered model that is not downloaded any more reads as automatic', () => {
    scene(
      { update, view: sceneView() },
      given(remembered('', Option.some(gemma))),
      ...openFrom(generate),
      found(qwen),
      expect(options(qwenOptions)).toExist(),
      click(options(qwenOptions)),
      expect(languageModel).toHaveValue(''),
    )
  })

  test('asks for a language model when none is downloaded, instead of the options', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(),
      expect(text('A language model is needed')).toExist(),
      expect(link('Download one')).toHaveAttr(
        'href',
        '/settings/models/language',
      ),
      expect(role('button', { name: /^Options/ })).not.toExist(),
      expect(start).toBeDisabled(),
    )
  })

  test('refuses a count out of bounds and says why, whether the options are open or not', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(qwen),
      click(options(qwenOptions)),
      typeInto(perAnswer, '12'),
      expect(
        text('Examples per answer must be a whole number from 1 to 10.'),
      ).toExist(),
      expect(start).toBeDisabled(),
      click(options('Options: Qwen3 0.6B, ? per answer, a few sentences')),
      expect(
        text('Examples per answer must be a whole number from 1 to 10.'),
      ).toExist(),
      expect(start).toBeDisabled(),
    )
  })

  test('writing shows which answer is being written and how far it is, and remembers the setup without waiting', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(gemma, qwen),
      click(options(gemmaOptions)),
      typeInto(business, 'una clínica dental'),
      change(languageModel, qwen),
      change(length, 'Short'),
      typeInto(perAnswer, '2'),
      change(classifier, 'urgent'),
      click(start),
      expect(role('progressbar')).toExist(),
      expect(text('Writing examples for "yes"')).toExist(),
      expect(text('1 of 2')).toExist(),
      expect(text('This can take a minute.')).toExist(),
      expect(start).not.toExist(),
      Command.expectExact(
        request('yes', {
          classifier: urgent,
          business: 'una clínica dental',
          count: 2,
          length: 'Short',
        }),
        SaveGeneratorSettings({
          description: 'una clínica dental',
          maybeModelId: Option.some(qwen),
        }),
      ),
      answered('yes', ['hoy mismo por favor']),
      expect(text('Writing examples for "no"')).toExist(),
      expect(text('2 of 2')).toExist(),
      answered('no', ['cuando puedan está bien']),
      expect(text('Keep the ones that read right.')).toExist(),
      savedSettings(),
    )
  })

  test('Cancel on the review closes the dialog without adding anything', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(qwen),
      click(start),
      ...writtenAll(),
      savedSettings(),
      click(role('checkbox', { name: 'no me abre la app' })),
      click(within(dialogPanel, role('button', { name: 'Cancel' }))),
      ...closeDialog(),
      expect(dialogPanel).not.toExist(),
      expect(text('No tests yet')).toExist(),
    )
  })

  test('lists the examples kept, with Select all and Clear, and adds the ones still kept', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(qwen),
      click(start),
      ...writtenAll(),
      savedSettings(),
      expect(text('Keep the ones that read right.')).toExist(),
      expectAll(all.role('checkbox')).toHaveCount(3),
      expect(role('checkbox', { name: 'no me abre la app' })).toHaveAttr(
        'aria-checked',
        'true',
      ),
      expect(text('Should answer: soporte')).toExist(),
      expect(text('Should answer: ventas')).toExist(),
      expect(text(/Could not write examples/)).not.toExist(),
      expect(role('button', { name: 'Add 3 tests' })).toBeEnabled(),
      click(role('button', { name: 'Clear' })),
      expect(role('button', { name: 'Add 0 tests' })).toBeDisabled(),
      expect(text('Keep at least one example to add it as a test.')).toExist(),
      click(role('button', { name: 'Select all' })),
      expect(role('button', { name: 'Add 3 tests' })).toBeEnabled(),
      expect(
        text('Keep at least one example to add it as a test.'),
      ).not.toExist(),
      click(role('checkbox', { name: 'mandame la factura' })),
      click(role('checkbox', { name: 'cuánto cuesta el plan?' })),
      expect(role('button', { name: 'Add 1 test' })).toBeEnabled(),
      click(role('button', { name: 'Add 1 test' })),
      expect(role('status', { name: 'Adding' })).toExist(),
      expect(role('button', { name: 'Try again' })).toBeDisabled(),
      Command.resolve(
        SaveGenerated,
        Message.CompletedSaveGenerated({
          tests: [
            ClassifierTest.make({
              id: 'generated',
              classifierId: area.id,
              text: 'no me abre la app',
              context: '',
              expected: Target.Label({ label: 'soporte' }),
              source: 'Generated',
              createdAt: 9,
            }),
          ],
        }),
      ),
      ...closeDialog(),
      expectAll(rows).toHaveCount(2),
      expect(rowAt(1)).toContainText('no me abre la app'),
      expect(dialogPanel).not.toExist(),
    )
  })

  test('Try again from the review writes everything again, from the first answer', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(qwen),
      click(start),
      ...writtenAll(),
      savedSettings(),
      click(tryAgain),
      expect(text('Writing examples for "contabilidad"')).toExist(),
      expect(text('1 of 3')).toExist(),
      Command.expectHas(request('contabilidad', { attempt: 2 })),
      savedSettings(),
      answered('contabilidad', ['otra factura'], 2),
      answered('soporte', ['otro problema'], 2),
      answered('ventas', ['otro precio'], 2),
      expectAll(all.role('checkbox')).toHaveCount(3),
      expect(role('checkbox', { name: 'otra factura' })).toExist(),
      expect(role('checkbox', { name: 'mandame la factura' })).not.toExist(),
    )
  })

  test('keeps what was written when one answer fails, and says which', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(qwen),
      click(start),
      answered('contabilidad', ['mandame la factura']),
      unanswered(
        'soporte',
        GenerateFailure.Other({ reason: 'Missing key at ["message2"]' }),
      ),
      answered('ventas', ['cuánto cuesta el plan?']),
      savedSettings(),
      expect(text('Could not write examples for: soporte.')).toExist(),
      expectAll(all.role('checkbox')).toHaveCount(2),
      expect(role('button', { name: 'Add 2 tests' })).toBeEnabled(),
      expect(tryAgain).toBeEnabled(),
    )
  })

  test('says why the tests could not be saved and lets the person add them again', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(qwen),
      click(start),
      ...writtenAll(),
      savedSettings(),
      click(role('button', { name: 'Add 3 tests' })),
      Command.resolve(
        SaveGenerated,
        Message.FailedSaveGenerated({ reason: 'disk full' }),
      ),
      expect(text('The tests could not be saved')).toExist(),
      expect(text('disk full')).toExist(),
      expect(role('button', { name: 'Add 3 tests' })).toBeEnabled(),
    )
  })

  test('when no answer could be written, says so in plain words with the technical reason small below, and keeps the setup to change it', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(gemma, qwen),
      click(start),
      unanswered('contabilidad', GenerateFailure.Other({ reason: 'first' })),
      unanswered('soporte', GenerateFailure.Other({ reason: 'second' })),
      unanswered('ventas', GenerateFailure.Other({ reason: 'out of memory' })),
      savedSettings(),
      expect(text('The examples could not be written')).toExist(),
      expect(
        text(
          'The AI’s reply came back incomplete. Try again, or ask for fewer examples, shorter messages or another model.',
        ),
      ).toExist(),
      expect(text('out of memory')).toExist(),
      expect(text('out of memory')).toHaveClass('text-xs'),
      expect(text('out of memory')).toHaveClass('text-muted-foreground'),
      expect(text(/JSON|token/i)).not.toExist(),
      expect(selector('#classifier-generate-business')).toExist(),
      click(options(gemmaOptions)),
      change(languageModel, qwen),
      expect(tryAgain).toBeEnabled(),
      click(tryAgain),
      expect(text('Writing examples for "contabilidad"')).toExist(),
      Command.expectHas(request('contabilidad', { attempt: 2 })),
      savedSettings(),
      answered('contabilidad', ['a'], 2),
      answered('soporte', ['b'], 2),
      answered('ventas', ['c'], 2),
    )
  })

  test('says the engine is not running when it stops mid-way', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      ...openFrom(generate),
      found(qwen),
      click(start),
      answered('contabilidad', ['mandame la factura']),
      unanswered('soporte', GenerateFailure.EngineUnavailable()),
      savedSettings(),
      expect(text('The engine is not running')).toExist(),
    )
  })
})
