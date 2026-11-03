import { Array, Option } from 'effect'
import {
  Command,
  type Locator,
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
  title,
  type as typeInto,
  withViewInputs,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import { FakeClient } from '@robotina/ai-transformers/testing'

import { EngineState } from '../../../ai/engine'
import { FIXTURE_CLASSIFIERS } from '../../../classification/fixture'
import type { Classifier } from '../../../domain/classifier'
import { Target } from '../../../domain/classifierFilter'
import * as ClassifierTest from '../../../domain/classifierTest'
import { Answer } from '../../../domain/verdict'
import {
  DeleteTest,
  LoadTests,
  Message,
  type Model,
  RunFailure,
  RunTests,
  SaveTest,
  init,
  receiveClassifier,
  update,
  view,
} from './tests'

const MODELS_HREF = '/settings/models/decision'

const READY = EngineState.Ready({ runtime: FakeClient.defaultRuntime })

const area: Classifier = Option.getOrThrow(
  Array.findFirst(FIXTURE_CLASSIFIERS, each => each.id === 'area'),
)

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

const loadedModel = (
  tests: ReadonlyArray<ClassifierTest.TestCase>,
  classifier: Classifier = area,
): Model => {
  const initial = init(classifier).model

  return update(initial, Message.CompletedLoadTests({ tests })).model
}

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

const runAll = role('button', { name: 'Run all' })
const add = role('button', { name: 'Add' })
const message = role('textbox', { name: 'Message' })
const earlier = role('textbox', { name: 'Earlier messages, one per line' })
const expected = role('combobox', { name: 'Expected answer' })
const remove = all.role('button', { name: 'Delete test' })
const rows = all.role('row')

const rowAt = (index: number): Locator => nth(rows, index)

describe('loading the cases', () => {
  test('shows a skeleton and nothing to run while the cases load', () => {
    scene(
      { update, view: sceneView() },
      given(init(area).model),
      expect(role('status', { name: 'Loading the tests' })).toExist(),
      expect(runAll).toBeDisabled(),
      expectAll(rows).toHaveCount(0),
      expect(text(/pass$/)).not.toExist(),
      expect(text(/not run$/)).not.toExist(),
    )
  })

  test('a failed load says why and Try again loads the cases again', () => {
    scene(
      { update, view: sceneView() },
      given(
        update(
          init(area).model,
          Message.FailedLoadTests({ reason: 'disk full' }),
        ).model,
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

  test('without cases the tab invites an example and has nothing to run', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      expect(text('No tests yet')).toExist(),
      expect(text('Use as test example')).toExist(),
      expectAll(rows).toHaveCount(0),
      expect(runAll).toBeDisabled(),
      expect(text(/pass$/)).not.toExist(),
      expect(text(/not run$/)).not.toExist(),
    )
  })
})

describe('the table', () => {
  test('lists a row per case with its message and expected label', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1), caseOf('second', 2)])),
      expect(role('columnheader', { name: 'Message' })).toExist(),
      expect(role('columnheader', { name: 'Expected' })).toExist(),
      expect(role('columnheader', { name: 'Last run' })).toExist(),
      expectAll(rows).toHaveCount(3),
      expect(rowAt(1)).toContainText('message first'),
      expect(rowAt(1)).toContainText('ventas'),
      expect(rowAt(2)).toContainText('message second'),
      expectAll(remove).toHaveCount(2),
    )
  })

  test('sorts the cases oldest first', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('late', 9), caseOf('early', 1)])),
      expect(rowAt(1)).toContainText('message early'),
      expect(rowAt(2)).toContainText('message late'),
    )
  })

  test('an expected level reads with "or above"', () => {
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

  test('shows each outcome of the last run', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel(everyOutcome())),
      expect(rowAt(1)).toContainText('70%'),
      expect(rowAt(2)).toContainText('said soporte · 71%'),
      expect(rowAt(3)).toContainText('No answer'),
      expect(rowAt(4)).toContainText('out of memory'),
      expect(rowAt(5)).toContainText('–'),
      expect(title('Not run with this version')).toExist(),
    )
  })

  test('says how the cases stand once some have run', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel(everyOutcome())),
      expect(text('1 of 4 pass')).toExist(),
    )
  })

  test('says the cases have not run before any run', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1), caseOf('second', 2)])),
      expect(text('2 tests, not run')).toExist(),
    )
  })

  test('a case with earlier messages shows a marker', () => {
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

  test('a saved edit to the question makes the outcomes read as not run', () => {
    const edited: Classifier = modifyFields(area, { version: () => 2 })

    scene(
      { update, view: sceneView() },
      given(receiveClassifier(loadedModel(everyOutcome()), edited)),
      expect(text('5 tests, not run')).toExist(),
      expect(text('70%')).not.toExist(),
      expect(text('said soporte · 71%')).not.toExist(),
      expectAll(all.title('Not run with this version')).toHaveCount(5),
    )
  })
})

describe('Run all', () => {
  test('is on with cases and the engine ready, and dispatches ClickedRunAll', () => {
    const cases = [caseOf('first', 1), caseOf('second', 2)]

    scene(
      { update, view: sceneView() },
      given(loadedModel(cases)),
      expect(runAll).toBeEnabled(),
      click(runAll),
      expect(role('button', { name: /Running 2 tests…/ })).toBeDisabled(),
      Command.resolve(
        RunTests,
        Message.CompletedRunTests({
          tests: [
            ClassifierTest.judge(
              caseOf('first', 1),
              area,
              Option.some(passedAnswer),
            ),
          ],
        }),
      ),
      expect(runAll).toBeEnabled(),
      expect(text('1 of 1 pass')).toExist(),
      expect(rowAt(1)).toContainText('70%'),
      expect(rowAt(2)).toContainText('–'),
    )
  })

  test('says "Running 1 test…" for one case', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      click(runAll),
      expect(role('button', { name: /Running 1 test…/ })).toBeDisabled(),
      Command.resolve(RunTests, Message.CompletedRunTests({ tests: [] })),
    )
  })

  test('is off while the engine is starting or not running, and says so', () => {
    scene(
      { update, view: sceneView({ engine: EngineState.Starting() }) },
      given(loadedModel([caseOf('first', 1)])),
      expect(runAll).toBeDisabled(),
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
      expect(runAll).toBeDisabled(),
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

  test('is off while a test is being added', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      typeInto(message, 'Quiero comprar'),
      click(add),
      expect(runAll).toBeDisabled(),
      Command.resolve(
        SaveTest,
        Message.CompletedSaveTest({ test: caseOf('second', 2) }),
      ),
      expect(runAll).toBeEnabled(),
    )
  })

  test('is off while a test is being deleted', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      click(nth(remove, 0)),
      expect(runAll).toBeDisabled(),
      Command.resolve(DeleteTest, Message.CompletedDeleteTest({ id: 'first' })),
    )
  })

  test('without kev downloaded the tab links to the Models page', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      click(runAll),
      Command.resolve(
        RunTests,
        Message.FailedRunTests({ failure: RunFailure.ModelNotDownloaded() }),
      ),
      expect(text('kev 0.6B is not downloaded')).toExist(),
      expect(role('link', { name: 'Download kev 0.6B' })).toHaveAttr(
        'href',
        MODELS_HREF,
      ),
      expect(runAll).toBeEnabled(),
    )
  })

  test('says the engine is not running when the run finds none', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      click(runAll),
      Command.resolve(
        RunTests,
        Message.FailedRunTests({ failure: RunFailure.EngineUnavailable() }),
      ),
      expect(text('The engine is not running')).toExist(),
    )
  })

  test('shows the reason of any other failure', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([caseOf('first', 1)])),
      click(runAll),
      Command.resolve(
        RunTests,
        Message.FailedRunTests({
          failure: RunFailure.Other({ reason: 'out of memory' }),
        }),
      ),
      expect(text('The tests could not run')).toExist(),
      expect(text('out of memory')).toExist(),
    )
  })
})

describe('adding a test', () => {
  test('starts with Add off until there is a message', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      expect(text('Add a test')).toExist(),
      expect(message).toHaveValue(''),
      expect(add).toBeDisabled(),
      typeInto(message, 'Quiero comprar'),
      expect(message).toHaveValue('Quiero comprar'),
      expect(add).toBeEnabled(),
      typeInto(message, '   '),
      expect(add).toBeDisabled(),
    )
  })

  test('the expected answer offers the targets of the classifier', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      expect(expected).toHaveValue('label:contabilidad'),
      expectAll(all.role('option')).toHaveCount(3),
      change(expected, 'label:ventas'),
      expect(expected).toHaveValue('label:ventas'),
    )
  })

  test('the earlier messages sit in a disclosure that opens', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      expect(selector('[inert] #classifier-test-context-text')).toExist(),
      click(role('button', { name: 'Earlier messages' })),
      expect(selector('[inert] #classifier-test-context-text')).not.toExist(),
      typeInto(earlier, 'Lucía: hola'),
      expect(earlier).toHaveValue('Lucía: hola'),
    )
  })

  test('clicking Add saves the draft, shows the case and clears the form', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      typeInto(message, 'Quiero comprar'),
      change(expected, 'label:ventas'),
      click(add),
      expect(role('button', { name: /Add/ })).toBeDisabled(),
      expect(role('status', { name: 'Adding' })).toExist(),
      Command.resolve(
        SaveTest,
        Message.CompletedSaveTest({ test: caseOf('first', 1) }),
      ),
      expect(rowAt(1)).toContainText('message first'),
      expect(message).toHaveValue(''),
      expect(expected).toHaveValue('label:ventas'),
      expect(add).toBeDisabled(),
      expect(text('No tests yet')).not.toExist(),
    )
  })

  test('a failed save says why and keeps the message', () => {
    scene(
      { update, view: sceneView() },
      given(loadedModel([])),
      typeInto(message, 'Quiero comprar'),
      click(add),
      Command.resolve(
        SaveTest,
        Message.FailedSaveTest({ reason: 'disk full' }),
      ),
      expect(text('The change could not be saved')).toExist(),
      expect(text('disk full')).toExist(),
      expect(message).toHaveValue('Quiero comprar'),
      expect(add).toBeEnabled(),
    )
  })
})

describe('deleting a test', () => {
  test('the delete button asks to delete the case and shows a spinner meanwhile', () => {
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
})
