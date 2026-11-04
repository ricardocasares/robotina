import { Option } from 'effect'
import {
  Command,
  type Locator,
  all,
  change,
  click,
  expect,
  expectAll,
  expectOutMessage,
  filter,
  first,
  given,
  nth,
  role,
  scene,
  selector,
  text,
  withViewInputs,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import { EngineState } from '../../ai/engine'
import { NO_CLASSIFIER, modelNotDownloaded } from '../../classification/worker'
import {
  type AppSettings,
  DEFAULTS,
  DEFAULT_DECISION_MODEL_ID,
  withDecisionModel,
} from '../../domain/appSettings'
import { ClassificationState } from '../../domain/classificationState'
import { type Classifier, Kind } from '../../domain/classifier'
import { Target } from '../../domain/classifierFilter'
import {
  Outcome,
  type TestCase,
  make as makeTest,
} from '../../domain/classifierTest'
import * as ExampleSet from '../../domain/exampleSet'
import { Answer } from '../../domain/verdict'
import { AppRoute, type ClassifiersRoute } from '../../route'
import * as Editor from './editor'
import {
  LoadClassifiers,
  LoadExamples,
  LoadSettings,
  Loaded,
  Message,
  type Model,
  Notice,
  OutMessage,
  RequeueStale,
  SaveDecisionModel,
  UpdateClassifier,
  enterRoute,
  init,
  update,
  view,
} from './page'
import * as Tests from './tests'

const option = (label: string) => ({
  label,
  maybeDescription: Option.none<string>(),
})

const area: Classifier = {
  id: 'area',
  name: 'Área',
  question: 'Which part of the business is message for?',
  kind: Kind.Choice({ options: [option('ventas'), option('soporte')] }),
  isEnabled: true,
  showsInChat: true,
  hue: 200,
  version: 2,
  updatedAt: 1_700_000_000,
}

const urgent: Classifier = {
  id: 'urgent',
  name: 'Urgente',
  question: 'Does message need a person to answer today?',
  kind: Kind.YesNo({ maybeYes: Option.none(), maybeNo: Option.none() }),
  isEnabled: false,
  showsInChat: false,
  hue: 280,
  version: 1,
  updatedAt: 1_700_000_100,
}

const mood: Classifier = {
  id: 'mood',
  name: 'Ánimo',
  question: 'How upset is the sender of message?',
  kind: Kind.Score({
    levels: [option('calm'), option('upset'), option('furious')],
  }),
  isEnabled: true,
  showsInChat: true,
  hue: 120,
  version: 1,
  updatedAt: 1_700_000_200,
}

const listRoute: ClassifiersRoute = AppRoute.Classifiers()
const newRoute = AppRoute.ClassifierNew()
const areaRoute = AppRoute.ClassifierEdit({ id: 'area' })
const goneRoute = AppRoute.ClassifierEdit({ id: 'gone' })
const testsRoute = AppRoute.ClassifierTests({ classifier: Option.none() })
const historyRoute = AppRoute.ClassifierHistory()

const sceneView = withViewInputs(view, {
  route: listRoute,
  classification: ClassificationState.Idle(),
  engine: EngineState.Starting(),
})

const withLoaded = (
  classifiers: ReadonlyArray<Classifier>,
  staleCounts: Readonly<Record<string, number>> = {},
): Model =>
  modifyFields(init(), {
    loaded: () => Loaded.Loaded({ classifiers, staleCounts }),
  })

const rowOf = (name: string): Locator => first(filter(rows, { hasText: name }))

const inRow = (name: string, locator: Locator): Locator =>
  within(rowOf(name), locator)

const enabledSwitch = (name: string): Locator =>
  inRow(name, role('switch', { name: 'On' }))

const skeletons = all.selector('[data-slot="skeleton"]')

const rows = all.selector('[data-slot="item"]')

const titleOf = (index: number): Locator =>
  nth(all.selector('[data-slot="item-title"]'), index)

const kev4b = 'onnx-community/kev-4b-ONNX'

const withSettings = (
  settings: AppSettings = DEFAULTS,
  maybeDownloaded: Option.Option<ReadonlyArray<string>> = Option.some([
    DEFAULT_DECISION_MODEL_ID,
    kev4b,
  ]),
  loaded: Model = withLoaded([area]),
): Model =>
  modifyFields(
    update(loaded, Message.CompletedLoadSettings({ settings })).model,
    {
      maybeDownloaded: () => maybeDownloaded,
    },
  )

const sceneAt = (route: ClassifiersRoute) => sceneView({ route })

const tintedTest = (
  id: string,
  classifier: Classifier,
  maybeOutcome: TestCase['maybeOutcome'] = Option.none(),
): TestCase => ({
  ...makeTest({
    id,
    classifierId: classifier.id,
    text: `mensaje ${id}`,
    context: '',
    expected: Target.Label({ label: 'ventas' }),
    source: 'Typed',
    createdAt: 100,
  }),
  maybeOutcome,
})

describe('the area', () => {
  const sectionNav = role('navigation', { name: 'Classifiers sections' })

  const sectionLink = (name: string) =>
    within(sectionNav, role('link', { name }))

  const everyRoute: ReadonlyArray<readonly [string, ClassifiersRoute, string]> =
    [
      ['the list', listRoute, 'Classifiers'],
      ['a classifier`s editor', areaRoute, 'Classifiers'],
      ['the fresh editor', newRoute, 'Define new'],
      ['the tests', testsRoute, 'Run tests'],
      [
        'the tests of a classifier',
        AppRoute.ClassifierTests({ classifier: Option.some('area') }),
        'Run tests',
      ],
      ['the history', historyRoute, 'Test in chats'],
    ]

  test.each(everyRoute)(
    'has the heading and the second sidebar on %s',
    (_name, route) => {
      scene(
        { update, view: sceneAt(route) },
        given(enterRoute(withLoaded([area]), route).model),
        expect(role('heading', { name: 'Classifiers', level: 1 })).toExist(),
        expect(sectionNav).toExist(),
        expectAll(
          all.selector('nav[aria-label="Classifiers sections"] a'),
        ).toHaveCount(4),
      )
    },
  )

  test('links the sidebar to the four pages', () => {
    scene(
      { update, view: sceneAt(listRoute) },
      given(withLoaded([area])),
      expect(sectionLink('Classifiers')).toHaveAttr('href', '/classifiers'),
      expect(sectionLink('Define new')).toHaveAttr('href', '/classifiers/new'),
      expect(sectionLink('Run tests')).toHaveAttr('href', '/classifiers/tests'),
      expect(sectionLink('Test in chats')).toHaveAttr(
        'href',
        '/classifiers/history',
      ),
    )
  })

  test.each(everyRoute)(
    'marks the item of %s as the current one, and only that',
    (_name, route, current) => {
      const names = ['Classifiers', 'Define new', 'Run tests', 'Test in chats']

      scene(
        { update, view: sceneAt(route) },
        given(enterRoute(withLoaded([area]), route).model),
        expect(sectionLink(current)).toHaveAttr('aria-current', 'page'),
        ...names
          .filter(name => name !== current)
          .map(name =>
            expect(sectionLink(name)).not.toHaveAttr('aria-current', 'page'),
          ),
      )
    },
  )
})

describe('the list', () => {
  const loaded = withLoaded([urgent, area, mood], {
    area: 312,
  })

  test('shows the rows and no New classifier button: defining one is in the sidebar', () => {
    scene(
      { update, view: sceneView() },
      given(loaded),
      expectAll(rows).toHaveCount(3),
      expect(role('link', { name: 'New classifier' })).not.toExist(),
    )
  })

  test('has one row per classifier, sorted by name regardless of case', () => {
    const named = (classifier: Classifier, name: string): Classifier =>
      modifyFields(classifier, { name: () => name })

    scene(
      { update, view: sceneView() },
      given(
        withLoaded([
          named(urgent, 'zeta'),
          named(area, 'Alfa'),
          named(mood, 'beta'),
        ]),
      ),
      expectAll(rows).toHaveCount(3),
      expect(titleOf(0)).toHaveText(/^Alfa/),
      expect(titleOf(1)).toHaveText(/^beta/),
      expect(titleOf(2)).toHaveText(/^zeta/),
    )
  })

  test('shows the name and question of a row, linking to its editor', () => {
    scene(
      { update, view: sceneView() },
      given(loaded),
      expect(inRow('Área', text(area.question))).toExist(),
      expect(inRow('Área', role('link', { name: /Área/ }))).toHaveAttr(
        'href',
        '/classifiers/area',
      ),
      expect(inRow('Urgente', role('link', { name: /Urgente/ }))).toHaveAttr(
        'href',
        '/classifiers/urgent',
      ),
    )
  })

  test('labels each row with the kind of its answer', () => {
    scene(
      { update, view: sceneView() },
      given(loaded),
      expect(inRow('Área', text('One of a list'))).toExist(),
      expect(inRow('Ánimo', text('A scale'))).toExist(),
      expect(inRow('Urgente', text('Yes or no'))).toExist(),
      expect(inRow('Urgente', text('A scale'))).not.toExist(),
    )
  })

  test('colours each row with the hue of its classifier', () => {
    scene(
      { update, view: sceneView() },
      given(loaded),
      expect(
        inRow('Área', selector('[data-slot="classifier-swatch"]')),
      ).toHaveAttr('data-tint', ''),
      expect(
        inRow('Área', selector('[data-slot="classifier-swatch"]')),
      ).toHaveStyle('--tint-hue', `${area.hue}`),
      expect(
        inRow('Urgente', selector('[data-slot="classifier-swatch"]')),
      ).toHaveStyle('--tint-hue', `${urgent.hue}`),
      expect(
        inRow('Ánimo', selector('[data-slot="classifier-swatch"]')),
      ).toHaveStyle('--tint-hue', `${mood.hue}`),
    )
  })

  test('shows each switch, called On, as the classifier has it', () => {
    scene(
      { update, view: sceneView() },
      given(loaded),
      expect(enabledSwitch('Área')).toHaveAttr('aria-checked', 'true'),
      expect(enabledSwitch('Urgente')).toHaveAttr('aria-checked', 'false'),
      expect(enabledSwitch('Área')).toBeEnabled(),
      expect(inRow('Área', role('switch', { name: 'Enabled' }))).not.toExist(),
    )
  })

  test('links each row to its tests, saying how they stand or inviting the first one', () => {
    const answer = Answer.Choice({
      label: 'ventas',
      probabilities: { ventas: 0.8, soporte: 0.2 },
      confidence: 0.6,
    })
    const passed = Option.some(Outcome.Passed({ version: 2, answer }))

    scene(
      { update, view: sceneView() },
      given(
        modifyFields(loaded, {
          tests: () => [
            tintedTest('a', area, passed),
            tintedTest('b', area, passed),
            tintedTest('c', mood),
          ],
        }),
      ),
      expect(
        inRow('Área', role('link', { name: 'Área tests: 2 of 2 pass' })),
      ).toHaveAttr('href', '/classifiers/tests?classifier=area'),
      expect(
        inRow('Ánimo', role('link', { name: 'Ánimo tests: 1 test, not run' })),
      ).toHaveAttr('href', '/classifiers/tests?classifier=mood'),
      expect(
        inRow('Urgente', role('link', { name: 'Urgente tests: No tests yet' })),
      ).toHaveAttr('href', '/classifiers/tests?classifier=urgent'),
      expect(inRow('Urgente', text('No tests yet'))).toExist(),
    )
  })

  test('says how many past messages lag the version, with an Update answers button, only on the classifiers that have some', () => {
    scene(
      { update, view: sceneView() },
      given(loaded),
      expect(inRow('Área', text('312 answers are out of date.'))).toExist(),
      expect(
        inRow('Área', role('button', { name: 'Update the answers of Área' })),
      ).toBeEnabled(),
      expect(inRow('Área', text('Update answers'))).toExist(),
      expect(inRow('Urgente', text(/out of date/))).not.toExist(),
      expect(
        inRow('Urgente', role('button', { name: /Update the answers/ })),
      ).not.toExist(),
      expectAll(all.selector('[data-slot="item-footer"]')).toHaveCount(1),
    )
  })

  test('says answer, not answers, for one', () => {
    scene(
      { update, view: sceneView() },
      given(withLoaded([area], { area: 1 })),
      expect(inRow('Área', text('1 answer is out of date.'))).toExist(),
    )
  })

  test('no longer talks of verdicts, scoring or re-running', () => {
    scene(
      { update, view: sceneView() },
      given(loaded),
      expect(text(/scored with the previous version/)).not.toExist(),
      expect(role('button', { name: /Re-run/ })).not.toExist(),
    )
  })

  test('has no settings card on top: the business description and the model are not in the way', () => {
    scene(
      { update, view: sceneView() },
      given(withSettings(DEFAULTS)),
      expect(role('textbox', { name: 'Your business' })).not.toExist(),
      expect(role('button', { name: 'Advanced' })).toHaveAttr(
        'aria-expanded',
        'false',
      ),
    )
  })
})

describe('an empty list', () => {
  test('invites the person to define the first classifier, with one link', () => {
    scene(
      { update, view: sceneView() },
      given(withLoaded([])),
      expect(text('No classifiers yet')).toExist(),
      expect(text(/A classifier is a question/)).not.toExist(),
      expectAll(
        all.role('link', { name: 'Define your first classifier' }),
      ).toHaveCount(1),
      expect(role('link', { name: 'Define your first classifier' })).toHaveAttr(
        'href',
        '/classifiers/new',
      ),
      expectAll(rows).toBeEmpty(),
      expectAll(skeletons).toBeEmpty(),
    )
  })

  test('shows no status line, since nothing is being answered', () => {
    scene(
      { update, view: sceneAt(listRoute) },
      given(withLoaded([])),
      expect(text(/Up to date/)).not.toExist(),
    )
  })
})
describe('a list that is not loaded', () => {
  test('shows placeholders while it is unread or loading', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expectAll(skeletons).toHaveCount(3),
      expect(role('status', { name: 'Loading the classifiers' })).toExist(),
      expectAll(rows).toBeEmpty(),
      expect(text('No classifiers yet')).not.toExist(),
    )
    scene(
      { update, view: sceneView() },
      given(modifyFields(init(), { loaded: () => Loaded.Loading() })),
      expectAll(skeletons).toHaveCount(3),
    )
  })

  test('says why it failed and reads again on Try again', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(init(), {
          loaded: () => Loaded.Failed({ reason: 'disk full' }),
        }),
      ),
      expect(text('The classifiers could not be read')).toExist(),
      expect(text('disk full')).toExist(),
      expectAll(skeletons).toBeEmpty(),
      click(role('button', { name: 'Try again' })),
      expect(role('status', { name: 'Loading the classifiers' })).toExist(),
      Command.expectExact(LoadClassifiers()),
      Command.resolve(
        LoadClassifiers,
        Message.CompletedLoadClassifiers({
          classifiers: [area],
          staleCounts: {},
          tests: [],
        }),
      ),
      expect(rowOf('Área')).toExist(),
      expect(text('The classifiers could not be read')).not.toExist(),
    )
  })
})
describe('the status line', () => {
  const statusView = (classification: ClassificationState) =>
    sceneView({ classification })

  test('says everything is up to date when it is idle', () => {
    scene(
      { update, view: statusView(ClassificationState.Idle()) },
      given(withLoaded([area])),
      expect(text('Up to date.')).toExist(),
      expect(text('Idle')).not.toExist(),
    )
  })

  test('counts what is left while it works', () => {
    scene(
      {
        update,
        view: statusView(ClassificationState.Working({ pending: 42 })),
      },
      given(withLoaded([area])),
      expect(text('Answering messages · 42 to go')).toExist(),
      expect(role('status', { name: 'Answering messages' })).toExist(),
    )
  })

  test('says every classifier is off when none is on', () => {
    scene(
      {
        update,
        view: statusView(ClassificationState.Off({ reason: NO_CLASSIFIER })),
      },
      given(withLoaded([area])),
      expect(text('Every classifier is off.')).toExist(),
      expect(role('link', { name: 'Download kev 0.6B' })).not.toExist(),
    )
  })

  test('says it is getting ready for any other reason it is off', () => {
    scene(
      {
        update,
        view: statusView(ClassificationState.Off({ reason: 'starting' })),
      },
      given(withLoaded([area])),
      expect(text('Getting ready…')).toExist(),
    )
  })

  test('asks for the model to be downloaded, with a link, when it is not', () => {
    scene(
      {
        update,
        view: statusView(
          ClassificationState.Off({
            reason: modelNotDownloaded(DEFAULT_DECISION_MODEL_ID),
          }),
        ),
      },
      given(withLoaded([area])),
      expect(text('kev 0.6B is not downloaded')).toExist(),
      expect(role('link', { name: 'Download kev 0.6B' })).toHaveAttr(
        'href',
        '/settings/models/decision',
      ),
    )
  })

  test('gives the reason it stopped', () => {
    scene(
      {
        update,
        view: statusView(
          ClassificationState.Failed({ reason: 'out of memory' }),
        ),
      },
      given(withLoaded([area])),
      expect(text('Robotina stopped answering messages')).toExist(),
      expect(text('out of memory')).toExist(),
    )
  })

  test('is not on the other pages', () => {
    scene(
      {
        update,
        view: sceneView({
          route: newRoute,
          classification: ClassificationState.Idle(),
        }),
      },
      given(enterRoute(withLoaded([area]), newRoute).model),
      expect(text(/Up to date/)).not.toExist(),
    )
  })
})
describe('the enable switch', () => {
  const toggled = modifyFields(area, { isEnabled: () => false })

  test('turns off at once, waits for the save and settles', () => {
    scene(
      { update, view: sceneView() },
      given(withLoaded([area, urgent])),
      click(enabledSwitch('Área')),
      expect(enabledSwitch('Área')).toHaveAttr('aria-checked', 'false'),
      expect(enabledSwitch('Área')).toBeDisabled(),
      expect(enabledSwitch('Urgente')).toBeEnabled(),
      Command.expectExact(UpdateClassifier({ classifier: toggled })),
      Command.resolve(
        UpdateClassifier,
        Message.CompletedUpdateClassifier({ classifier: toggled }),
      ),
      expect(enabledSwitch('Área')).toHaveAttr('aria-checked', 'false'),
      expect(enabledSwitch('Área')).toBeEnabled(),
    )
  })

  test('turns on a disabled classifier', () => {
    scene(
      { update, view: sceneView() },
      given(withLoaded([urgent])),
      click(enabledSwitch('Urgente')),
      expect(enabledSwitch('Urgente')).toHaveAttr('aria-checked', 'true'),
      Command.expectExact(
        UpdateClassifier({
          classifier: modifyFields(urgent, { isEnabled: () => true }),
        }),
      ),
      Command.resolve(
        UpdateClassifier,
        Message.CompletedUpdateClassifier({
          classifier: modifyFields(urgent, { isEnabled: () => true }),
        }),
      ),
    )
  })

  test('goes back and says so when the save fails', () => {
    scene(
      { update, view: sceneView() },
      given(withLoaded([area])),
      click(enabledSwitch('Área')),
      Command.resolve(
        UpdateClassifier,
        Message.FailedUpdateClassifier({ id: 'area', reason: 'disk full' }),
      ),
      expect(enabledSwitch('Área')).toHaveAttr('aria-checked', 'true'),
      expect(enabledSwitch('Área')).toBeEnabled(),
      expect(text('Something went wrong')).toExist(),
      expect(text('Could not update Área. disk full')).toExist(),
    )
  })
})

describe('the update button', () => {
  const stale = withLoaded([area, urgent], { area: 312 })

  const rerun = inRow(
    'Área',
    role('button', { name: 'Update the answers of Área' }),
  )

  test('queues the past messages, waits, then says it is updating and takes the stale line away', () => {
    scene(
      { update, view: sceneView() },
      given(stale),
      click(rerun),
      expect(rerun).toBeDisabled(),
      expect(inRow('Área', role('status', { name: 'Updating' }))).toExist(),
      Command.expectExact(RequeueStale({ id: 'area' })),
      Command.resolve(
        RequeueStale,
        Message.CompletedRequeueStale({ id: 'area', count: 312 }),
      ),
      expect(inRow('Área', text(/out of date/))).not.toExist(),
      expect(text('Updating 312 answers')).toExist(),
    )
  })

  test('says it is updating one answer, in the singular', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(stale, {
          maybeNotice: () => Option.some(Notice.Queued({ count: 1 })),
        }),
      ),
      expect(text('Updating 1 answer')).toExist(),
    )
  })

  test('says when there was nothing to update', () => {
    scene(
      { update, view: sceneView() },
      given(stale),
      click(rerun),
      Command.resolve(
        RequeueStale,
        Message.CompletedRequeueStale({ id: 'area', count: 0 }),
      ),
      expect(text('Nothing to update')).toExist(),
    )
  })

  test('says when it failed, and keeps the stale line', () => {
    scene(
      { update, view: sceneView() },
      given(stale),
      click(rerun),
      Command.resolve(
        RequeueStale,
        Message.FailedRequeueStale({ id: 'area', reason: 'disk full' }),
      ),
      expect(text('Could not re-run Área. disk full')).toExist(),
      expect(inRow('Área', text(/out of date/))).toExist(),
      expect(rerun).toBeEnabled(),
    )
  })

  test('the notice goes away when dismissed', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(stale, {
          maybeNotice: () => Option.some(Notice.Queued({ count: 1 })),
        }),
      ),
      expect(text('Updating 1 answer')).toExist(),
      click(role('button', { name: 'Dismiss' })),
      expect(text('Updating 1 answer')).not.toExist(),
    )
  })
})

const noticedModel = (): Model =>
  modifyFields(withLoaded([area]), {
    maybeNotice: () => Option.some(Notice.Deleted({ name: 'Área' })),
  })

describe('the notices of the list', () => {
  const fresh = modifyFields(urgent, { id: () => 'fresh', name: () => 'Nuevo' })

  const withNotice = (notice: Notice): Model =>
    modifyFields(withLoaded([area, urgent]), {
      maybeNotice: () => Option.some(notice),
    })

  test('a classifier that was saved is named, new or edited', () => {
    scene(
      { update, view: sceneView() },
      given(withNotice(Notice.Saved({ classifier: fresh }))),
      expect(role('status', { name: /Nuevo is saved/ })).toExist(),
      expect(text('Nuevo is saved')).toExist(),
    )
    scene(
      { update, view: sceneView() },
      given(withNotice(Notice.Saved({ classifier: area }))),
      expect(text('Área is saved')).toExist(),
    )
  })

  test('a deleted classifier is named', () => {
    scene(
      { update, view: sceneView() },
      given(withNotice(Notice.Deleted({ name: 'Área' }))),
      expect(text('Área is deleted')).toExist(),
    )
  })

  test('a failure says something went wrong, with the reason', () => {
    scene(
      { update, view: sceneView() },
      given(withNotice(Notice.Failed({ reason: 'disk full' }))),
      expect(text('Something went wrong')).toExist(),
      expect(text('disk full')).toExist(),
    )
  })

  test('each goes away when dismissed', () => {
    scene(
      { update, view: sceneView() },
      given(withNotice(Notice.Saved({ classifier: area }))),
      expect(text('Área is saved')).toExist(),
      click(role('button', { name: 'Dismiss' })),
      expect(text('Área is saved')).not.toExist(),
    )
    scene(
      { update, view: sceneView() },
      given(withNotice(Notice.Deleted({ name: 'Área' }))),
      click(role('button', { name: 'Dismiss' })),
      expect(text('Área is deleted')).not.toExist(),
    )
  })

  test('they sit on the list and nowhere else', () => {
    const noticed = withNotice(Notice.Deleted({ name: 'Área' }))
    const elsewhere: ReadonlyArray<ClassifiersRoute> = [
      newRoute,
      areaRoute,
      testsRoute,
      historyRoute,
    ]

    scene(
      { update, view: sceneAt(listRoute) },
      given(noticed),
      expect(text('Área is deleted')).toExist(),
    )
    elsewhere.forEach(route => {
      scene(
        { update, view: sceneAt(route) },
        given(noticed),
        expect(text('Área is deleted')).not.toExist(),
      )
    })
  })

  test('the notice is gone when the person returns to the list after another page', () => {
    scene(
      { update, view: sceneAt(listRoute) },
      given(
        enterRoute(enterRoute(noticedModel(), testsRoute).model, listRoute)
          .model,
      ),
      expect(text('Área is deleted')).not.toExist(),
    )
  })

  test('the notice a save leaves is shown by the list the person is sent to', () => {
    const afterSave = update(
      enterRoute(withLoaded([area, urgent]), areaRoute).model,
      Message.GotEditorMessage({
        message: Editor.Message.CompletedSaveClassifier({
          classifier: modifyFields(area, { name: () => 'Área nueva' }),
        }),
      }),
    ).model

    scene(
      { update, view: sceneAt(listRoute) },
      given(enterRoute(afterSave, listRoute).model),
      expect(text('Área nueva is saved')).toExist(),
    )
  })
})

describe('the other pages', () => {
  const testsHeading = role('heading', { name: 'Run tests', level: 2 })
  const historyHeading = role('heading', {
    name: 'Test in chats',
    level: 2,
  })

  test('the tests route shows the Run tests page once the list is read', () => {
    scene(
      { update, view: sceneAt(testsRoute) },
      given(enterRoute(withLoaded([area, urgent]), testsRoute).model),
      expect(testsHeading).toExist(),
      expect(historyHeading).not.toExist(),
      expect(text('No classifiers yet')).not.toExist(),
      expectAll(rows).toBeEmpty(),
    )
  })

  test('the tests route with a classifier shows the same page', () => {
    scene(
      {
        update,
        view: sceneAt(
          AppRoute.ClassifierTests({ classifier: Option.some('area') }),
        ),
      },
      given(
        enterRoute(
          withLoaded([area, urgent]),
          AppRoute.ClassifierTests({ classifier: Option.some('area') }),
        ).model,
      ),
      expect(testsHeading).toExist(),
    )
  })

  test('the history route shows the Test in chats page once the list is read', () => {
    scene(
      { update, view: sceneAt(historyRoute) },
      given(enterRoute(withLoaded([area, urgent]), historyRoute).model),
      expect(historyHeading).toExist(),
      expect(testsHeading).not.toExist(),
      expectAll(rows).toBeEmpty(),
    )
  })

  const noClassifierRoutes = [
    ['the list', listRoute],
    ['Run tests', testsRoute],
    ['Test in chats', historyRoute],
  ] as const

  test.each(noClassifierRoutes)(
    'shows the same state with no classifier on %s, with a way to define one and to load the examples',
    (_name, route) => {
      scene(
        { update, view: sceneAt(route) },
        given(enterRoute(withLoaded([]), route).model),
        expect(text('No classifiers yet')).toExist(),
        expect(
          role('link', { name: 'Define your first classifier' }),
        ).toHaveAttr('href', '/classifiers/new'),
        expect(
          role('button', { name: 'Load the Dunder Mifflin examples' }),
        ).toExist(),
        expect(text('Every classifier is off')).not.toExist(),
      )
    },
  )

  test('loading the examples from Run tests fills the page', () => {
    scene(
      { update, view: sceneAt(testsRoute) },
      given(enterRoute(withLoaded([]), testsRoute).model),
      click(role('button', { name: 'Load the Dunder Mifflin examples' })),
      Command.resolve(LoadExamples, Message.CompletedLoadExamples()),
      Command.resolve(
        LoadClassifiers,
        Message.CompletedLoadClassifiers({
          classifiers: ExampleSet.build(0).classifiers,
          staleCounts: {},
          tests: ExampleSet.build(0).tests,
        }),
      ),
      Command.resolve(
        Tests.LoadTests,
        Tests.Message.CompletedLoadTests({ tests: ExampleSet.build(0).tests }),
      ),
      Command.resolve(
        Tests.LoadSettings,
        Tests.Message.CompletedLoadSettings({
          business: '',
          maybeGeneratorModelId: Option.none(),
        }),
      ),
      expect(text('No classifiers yet')).not.toExist(),
      expect(testsHeading).toExist(),
      expect(role('button', { name: 'Add a test' })).toExist(),
      expectAll(all.role('row')).not.toHaveCount(0),
    )
  })

  test('a failed load of the examples shows on the page it was asked from', () => {
    scene(
      { update, view: sceneAt(historyRoute) },
      given(enterRoute(withLoaded([]), historyRoute).model),
      click(role('button', { name: 'Load the Dunder Mifflin examples' })),
      Command.resolve(
        LoadExamples,
        Message.FailedLoadExamples({ reason: 'disk full' }),
      ),
      expect(text('Something went wrong')).toExist(),
      expect(text('Could not load the examples. disk full')).toExist(),
      expect(text('No classifiers yet')).toExist(),
    )
  })

  test('both hold a placeholder while the list loads', () => {
    scene(
      { update, view: sceneAt(testsRoute) },
      given(enterRoute(init(), testsRoute).model),
      expect(testsHeading).not.toExist(),
      expectAll(skeletons).toHaveCount(3),
    )
    scene(
      { update, view: sceneAt(historyRoute) },
      given(enterRoute(init(), historyRoute).model),
      expect(historyHeading).not.toExist(),
      expectAll(skeletons).toHaveCount(3),
    )
  })

  test('both offer to try again when the list could not be read', () => {
    scene(
      { update, view: sceneAt(testsRoute) },
      given(
        modifyFields(enterRoute(init(), testsRoute).model, {
          loaded: () => Loaded.Failed({ reason: 'disk full' }),
        }),
      ),
      expect(text('The classifiers could not be read')).toExist(),
      expect(role('button', { name: 'Try again' })).toExist(),
    )
  })

  test('the pages show no status line of the list and no notice', () => {
    scene(
      { update, view: sceneAt(testsRoute) },
      given(enterRoute(noticedModel(), testsRoute).model),
      expect(text(/Up to date/)).not.toExist(),
      expect(text('Área is deleted')).not.toExist(),
    )
  })
})

describe('the editor routes', () => {
  const backLinks = all.role('link', { name: 'Classifiers' })

  test('the fresh editor has the heading of a new classifier, with no back link and no list', () => {
    scene(
      { update, view: sceneAt(newRoute) },
      given(enterRoute(init(), newRoute).model),
      expect(role('heading', { name: 'Define new' })).toExist(),
      expectAll(backLinks).toHaveCount(1),
      expect(text('No classifiers yet')).not.toExist(),
      expectAll(skeletons).toBeEmpty(),
      expect(role('textbox', { name: 'Name' })).toExist(),
    )
  })

  test('a stored classifier`s editor has a back link to the list and its name as the heading', () => {
    scene(
      { update, view: sceneAt(areaRoute) },
      given(enterRoute(withLoaded([area, urgent]), areaRoute).model),
      expectAll(backLinks).toHaveCount(2),
      expect(role('heading', { name: 'Área' })).toExist(),
      expect(role('textbox', { name: 'Name' })).toHaveValue('Área'),
      expect(selector('[data-slot="item-group"]')).not.toExist(),
      expect(text('This classifier no longer exists')).not.toExist(),
    )
  })

  test('the heading of a stored classifier carries its colour and links to its tests', () => {
    scene(
      { update, view: sceneAt(areaRoute) },
      given(
        enterRoute(
          modifyFields(withLoaded([area, urgent]), {
            tests: () => [tintedTest('a', area)],
          }),
          areaRoute,
        ).model,
      ),
      expect(selector('[data-slot="tint-dot"]')).toHaveStyle(
        '--tint-hue',
        `${area.hue}`,
      ),
      expect(role('link', { name: 'Área tests: 1 test, not run' })).toHaveAttr(
        'href',
        '/classifiers/tests?classifier=area',
      ),
    )
  })

  test('hold a placeholder while the list loads', () => {
    scene(
      { update, view: sceneAt(areaRoute) },
      given(enterRoute(init(), areaRoute).model),
      expectAll(backLinks).toHaveCount(2),
      expect(role('heading', { name: 'Classifier' })).toExist(),
      expectAll(skeletons).toHaveCount(3),
      expect(text('This classifier no longer exists')).not.toExist(),
    )
  })

  test('say when the classifier no longer exists, with a link to the list', () => {
    scene(
      { update, view: sceneAt(goneRoute) },
      given(enterRoute(withLoaded([area]), goneRoute).model),
      expect(text('This classifier no longer exists')).toExist(),
      expect(role('link', { name: 'See all classifiers' })).toHaveAttr(
        'href',
        '/classifiers',
      ),
      expectAll(backLinks).toHaveCount(2),
      expectAll(skeletons).toBeEmpty(),
    )
  })

  test('offer to try again when the list could not be read', () => {
    scene(
      { update, view: sceneAt(goneRoute) },
      given(
        modifyFields(enterRoute(init(), goneRoute).model, {
          loaded: () => Loaded.Failed({ reason: 'disk full' }),
        }),
      ),
      expect(text('The classifiers could not be read')).toExist(),
      expect(text('This classifier no longer exists')).not.toExist(),
      click(role('button', { name: 'Try again' })),
      Command.expectExact(LoadClassifiers()),
      Command.resolve(
        LoadClassifiers,
        Message.CompletedLoadClassifiers({
          classifiers: [],
          staleCounts: {},
          tests: [],
        }),
      ),
      expect(text('This classifier no longer exists')).toExist(),
    )
  })

  test('do not show the status line or the list', () => {
    scene(
      { update, view: sceneAt(newRoute) },
      given(enterRoute(withLoaded([area]), newRoute).model),
      expect(text(/Up to date/)).not.toExist(),
      expect(selector('[data-slot="item-group"]')).not.toExist(),
    )
  })
})

describe('the fresh editor', () => {
  const typed = (): Model =>
    update(
      enterRoute(withLoaded([area]), newRoute).model,
      Message.GotEditorMessage({
        message: Editor.Message.UpdatedName({ value: 'Borrador' }),
      }),
    ).model

  const name = role('textbox', { name: 'Name' })

  test('shows what the person typed when they come back to it from another page', () => {
    scene(
      { update, view: sceneAt(newRoute) },
      given(
        enterRoute(enterRoute(typed(), historyRoute).model, newRoute).model,
      ),
      expect(name).toHaveValue('Borrador'),
    )
  })

  test('shows what the person typed after a walk through the list and the tests', () => {
    scene(
      { update, view: sceneAt(newRoute) },
      given(
        enterRoute(
          enterRoute(enterRoute(typed(), listRoute).model, testsRoute).model,
          newRoute,
        ).model,
      ),
      expect(name).toHaveValue('Borrador'),
    )
  })

  test('Cancel closes it and asks for the list', () => {
    scene(
      { update, view: sceneAt(newRoute) },
      given(typed()),
      expect(name).toHaveValue('Borrador'),
      click(role('button', { name: 'Cancel' })),
      expectOutMessage(OutMessage.RequestedNavigate({ href: '/classifiers' })),
    )
  })

  test('starts blank again after Cancel', () => {
    const cancelled = update(
      typed(),
      Message.GotEditorMessage({ message: Editor.Message.ClickedCancel() }),
    ).model

    scene(
      { update, view: sceneAt(newRoute) },
      given(enterRoute(cancelled, newRoute).model),
      expect(name).toHaveValue(''),
    )
  })
})

describe('Advanced', () => {
  const modelSelect = role('combobox', { name: 'Decision model' })
  const advanced = role('button', { name: 'Advanced' })

  test('is absent until the settings are read', () => {
    scene(
      { update, view: sceneView() },
      given(withLoaded([area])),
      expect(advanced).not.toExist(),
      expect(modelSelect).not.toExist(),
    )
  })

  test('is a closed disclosure at the foot of the list once they are', () => {
    scene(
      { update, view: sceneView() },
      given(withSettings()),
      expect(advanced).toExist(),
      expect(advanced).toHaveAttr('aria-expanded', 'false'),
    )
  })

  test('is there with no classifier too', () => {
    scene(
      { update, view: sceneView() },
      given(withSettings(DEFAULTS, undefined, withLoaded([]))),
      expect(text('No classifiers yet')).toExist(),
      expect(advanced).toExist(),
    )
  })

  test('opens to the decision model and closes again', () => {
    scene(
      { update, view: sceneView() },
      given(withSettings()),
      click(advanced),
      expect(advanced).toHaveAttr('aria-expanded', 'true'),
      expect(modelSelect).toHaveValue(DEFAULT_DECISION_MODEL_ID),
      click(advanced),
      expect(advanced).toHaveAttr('aria-expanded', 'false'),
    )
  })

  test('offers the downloaded kev models and saves the one picked', () => {
    scene(
      { update, view: sceneView() },
      given(modifyFields(withSettings(), { isAdvancedOpen: () => true })),
      expect(modelSelect).toHaveValue(DEFAULT_DECISION_MODEL_ID),
      expectAll(all.role('option')).toHaveCount(2),
      expect(role('option', { name: 'kev 4B' })).toExist(),
      change(modelSelect, kev4b),
      Command.expectExact(SaveDecisionModel({ modelId: kev4b })),
      expect(modelSelect).toBeDisabled(),
      Command.resolve(
        SaveDecisionModel,
        Message.CompletedSaveSettings({
          settings: withDecisionModel(DEFAULTS, kev4b),
        }),
      ),
      expect(modelSelect).toHaveValue(kev4b),
      expect(modelSelect).not.toBeDisabled(),
    )
  })

  test('marks the chosen model when it is not downloaded, and links to the Models page when none is', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(withSettings(DEFAULTS, Option.some([])), {
          isAdvancedOpen: () => true,
        }),
      ),
      expectAll(all.role('option')).toHaveCount(1),
      expect(role('option', { name: 'kev 0.6B (not downloaded)' })).toExist(),
      expect(role('link', { name: 'Models page' })).toHaveAttr(
        'href',
        '/settings/models/decision',
      ),
    )
  })

  test('waits for the engine before offering a choice', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(withSettings(DEFAULTS, Option.none()), {
          isAdvancedOpen: () => true,
        }),
      ),
      expect(modelSelect).toBeDisabled(),
      expect(text(/Waiting for the engine/)).toExist(),
    )
  })

  test('says when a change could not be saved, and reads the settings again', () => {
    scene(
      { update, view: sceneView() },
      given(modifyFields(withSettings(), { isAdvancedOpen: () => true })),
      change(modelSelect, kev4b),
      Command.resolve(
        SaveDecisionModel,
        Message.FailedSaveSettings({ reason: 'disk full' }),
      ),
      expect(text('The change could not be saved')).toExist(),
      expect(text('disk full')).toExist(),
      Command.resolve(
        LoadSettings,
        Message.CompletedLoadSettings({ settings: DEFAULTS }),
      ),
    )
  })

  test('has no business description to edit: it moved to the tests page', () => {
    scene(
      { update, view: sceneView() },
      given(modifyFields(withSettings(), { isAdvancedOpen: () => true })),
      expect(role('textbox', { name: 'Your business' })).not.toExist(),
      expect(role('button', { name: 'Save' })).not.toExist(),
    )
  })
})

describe('the examples', () => {
  const empty = modifyFields(init(), {
    loaded: () => Loaded.Loaded({ classifiers: [], staleCounts: {} }),
  })

  test('the empty list offers them, and the notice says they are ready', () => {
    scene(
      { update, view: sceneView() },
      given(empty),
      expect(
        role('button', { name: 'Load the Dunder Mifflin examples' }),
      ).toExist(),
      click(role('button', { name: 'Load the Dunder Mifflin examples' })),
      Command.resolve(LoadExamples, Message.CompletedLoadExamples()),
      Command.resolve(
        LoadClassifiers,
        Message.CompletedLoadClassifiers({
          classifiers: ExampleSet.build(0).classifiers,
          staleCounts: {},
          tests: ExampleSet.build(0).tests,
        }),
      ),
      expect(text('The Dunder Mifflin examples are ready')).toExist(),
      expect(
        role('button', { name: 'Load the Dunder Mifflin examples' }),
      ).not.toExist(),
      expect(text('Department')).toExist(),
      expect(text('Urgency')).toExist(),
      expect(text('Complaint')).toExist(),
    )
  })
})
