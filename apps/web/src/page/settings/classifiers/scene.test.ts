import { Option } from 'effect'
import {
  Command,
  type Locator,
  all,
  change,
  click,
  expect,
  expectAll,
  filter,
  first,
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

import { EngineState } from '../../../ai/engine'
import { modelNotDownloaded } from '../../../classification/worker'
import {
  type AppSettings,
  DEFAULTS,
  DEFAULT_DECISION_MODEL_ID,
  withBusinessDescription,
  withDecisionModel,
} from '../../../domain/appSettings'
import { ClassificationState } from '../../../domain/classificationState'
import { type Classifier, Kind } from '../../../domain/classifier'
import {
  LoadClassifiers,
  LoadSettings,
  Loaded,
  Message,
  type Model,
  Notice,
  RequeueStale,
  SaveSettings,
  UpdateClassifier,
  enterRoute,
  init,
  update,
  view,
} from './page'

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
  version: 1,
  updatedAt: 1_700_000_200,
}

const sceneView = withViewInputs(view, {
  route: { _tag: 'SettingsClassifiers' },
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

const rowOf = (name: string): Locator =>
  first(filter(all.role('listitem'), { hasText: name }))

const inRow = (name: string, locator: Locator): Locator =>
  within(rowOf(name), locator)

const enabledSwitch = (name: string): Locator =>
  inRow(name, role('switch', { name: 'Enabled' }))

const skeletons = all.selector('[data-slot="skeleton"]')

const titleOf = (index: number): Locator =>
  nth(all.selector('[data-slot="item-title"]'), index)

describe('the list', () => {
  const loaded = withLoaded([urgent, area, mood], { area: 312 })

  test('shows the heading, its description and the New classifier link', () => {
    scene(
      { update, view: sceneView() },
      given(loaded),
      expect(role('heading', { name: 'Classifiers' })).toExist(),
      expect(
        text('The questions Robotina asks of every incoming message.'),
      ).toExist(),
      expectAll(all.role('link', { name: 'New classifier' })).toHaveCount(1),
      expect(role('link', { name: 'New classifier' })).toHaveAttr(
        'href',
        '/settings/classifiers/new',
      ),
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
      expectAll(all.role('listitem')).toHaveCount(3),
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
        '/settings/classifiers/area',
      ),
      expect(inRow('Urgente', role('link', { name: /Urgente/ }))).toHaveAttr(
        'href',
        '/settings/classifiers/urgent',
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

  test('shows each enabled switch as the classifier has it', () => {
    scene(
      { update, view: sceneView() },
      given(loaded),
      expect(enabledSwitch('Área')).toHaveAttr('aria-checked', 'true'),
      expect(enabledSwitch('Urgente')).toHaveAttr('aria-checked', 'false'),
      expect(enabledSwitch('Área')).toBeEnabled(),
    )
  })

  test('says how many messages lag the version, with a Re-run, only on the classifiers that have some', () => {
    scene(
      { update, view: sceneView() },
      given(loaded),
      expect(
        inRow('Área', text('312 messages scored with the previous version')),
      ).toExist(),
      expect(
        inRow('Área', role('button', { name: 'Re-run Área' })),
      ).toBeEnabled(),
      expect(
        inRow('Urgente', text('messages scored with the previous version')),
      ).not.toExist(),
      expect(
        inRow('Urgente', role('button', { name: /Re-run/ })),
      ).not.toExist(),
      expectAll(all.selector('[data-slot="item-footer"]')).toHaveCount(1),
    )
  })

  test('says message, not messages, for one', () => {
    scene(
      { update, view: sceneView() },
      given(withLoaded([area], { area: 1 })),
      expect(
        inRow('Área', text('1 message scored with the previous version')),
      ).toExist(),
    )
  })
})

describe('an empty list', () => {
  test('invites the person to write the first classifier, with one link', () => {
    scene(
      { update, view: sceneView() },
      given(withLoaded([])),
      expect(text('No classifiers yet')).toExist(),
      expect(
        text(
          'Write a question about your messages and Robotina scores every incoming one.',
        ),
      ).toExist(),
      expectAll(all.role('link', { name: 'New classifier' })).toHaveCount(1),
      expectAll(all.role('listitem')).toBeEmpty(),
      expectAll(skeletons).toBeEmpty(),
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
      expectAll(all.role('listitem')).toBeEmpty(),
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

  test('says Idle', () => {
    scene(
      { update, view: statusView(ClassificationState.Idle()) },
      given(withLoaded([area])),
      expect(text('Idle')).toExist(),
    )
  })

  test('counts what is pending while it works', () => {
    scene(
      {
        update,
        view: statusView(ClassificationState.Working({ pending: 42 })),
      },
      given(withLoaded([area])),
      expect(text('Working · 42 pending')).toExist(),
      expect(role('status', { name: 'Classifying messages' })).toExist(),
    )
  })

  test('gives the reason it is off', () => {
    scene(
      {
        update,
        view: statusView(
          ClassificationState.Off({ reason: 'enable a classifier' }),
        ),
      },
      given(withLoaded([area])),
      expect(text('Off · enable a classifier')).toExist(),
      expect(role('link', { name: 'Download kev 0.6B' })).not.toExist(),
    )
  })

  test('links to the decision models when the model is not downloaded', () => {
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
      expect(text('Off · kev 0.6B is not downloaded')).toExist(),
      expect(role('link', { name: 'Download kev 0.6B' })).toHaveAttr(
        'href',
        '/settings/models/decision',
      ),
    )
  })

  test('gives the reason it failed', () => {
    scene(
      {
        update,
        view: statusView(
          ClassificationState.Failed({ reason: 'out of memory' }),
        ),
      },
      given(withLoaded([area])),
      expect(text('Failed · out of memory')).toExist(),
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

describe('the re-run', () => {
  const stale = withLoaded([area, urgent], { area: 312 })

  const rerun = inRow('Área', role('button', { name: 'Re-run Área' }))

  test('queues the stale verdicts, waits, then confirms and takes the stale line away', () => {
    scene(
      { update, view: sceneView() },
      given(stale),
      click(rerun),
      expect(rerun).toBeDisabled(),
      expect(inRow('Área', role('status', { name: 'Re-running' }))).toExist(),
      Command.expectExact(RequeueStale({ id: 'area' })),
      Command.resolve(
        RequeueStale,
        Message.CompletedRequeueStale({ id: 'area', count: 312 }),
      ),
      expect(
        inRow('Área', text('312 messages scored with the previous version')),
      ).not.toExist(),
      expect(text('Queued 312 messages')).toExist(),
      expect(
        text(
          'Robotina will score them again with the current version of Área.',
        ),
      ).toExist(),
    )
  })

  test('says when there was nothing to queue', () => {
    scene(
      { update, view: sceneView() },
      given(stale),
      click(rerun),
      Command.resolve(
        RequeueStale,
        Message.CompletedRequeueStale({ id: 'area', count: 0 }),
      ),
      expect(text('Nothing to score again')).toExist(),
      expect(text('Every verdict of Área is up to date.')).toExist(),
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
      expect(
        inRow('Área', text('312 messages scored with the previous version')),
      ).toExist(),
      expect(rerun).toBeEnabled(),
    )
  })

  test('the notice goes away when dismissed', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(stale, {
          maybeNotice: () =>
            Option.some(Notice.Queued({ id: 'area', count: 1 })),
        }),
      ),
      expect(text('Queued 1 message')).toExist(),
      click(role('button', { name: 'Dismiss' })),
      expect(text('Queued 1 message')).not.toExist(),
    )
  })
})

describe('the editor routes', () => {
  const newRoute = { _tag: 'SettingsClassifierNew' } as const

  const areaRoute = { _tag: 'SettingsClassifier', id: 'area' } as const

  const goneRoute = { _tag: 'SettingsClassifier', id: 'gone' } as const

  test('show a back link to the list and the heading of a new classifier', () => {
    scene(
      { update, view: sceneView({ route: newRoute }) },
      given(enterRoute(init(), newRoute).model),
      expect(role('link', { name: 'Classifiers' })).toHaveAttr(
        'href',
        '/settings/classifiers',
      ),
      expect(role('heading', { name: 'New classifier' })).toExist(),
      expect(text('No classifiers yet')).not.toExist(),
      expectAll(all.role('link', { name: 'New classifier' })).toBeEmpty(),
      expectAll(skeletons).toBeEmpty(),
    )
  })

  test('name the classifier being edited in the heading', () => {
    scene(
      { update, view: sceneView({ route: areaRoute }) },
      given(enterRoute(withLoaded([area, urgent]), areaRoute).model),
      expect(role('link', { name: 'Classifiers' })).toExist(),
      expect(role('heading', { name: 'Área' })).toExist(),
      expect(selector('[data-slot="item-group"]')).not.toExist(),
      expect(text('This classifier no longer exists')).not.toExist(),
    )
  })

  test('hold a placeholder while the list loads', () => {
    scene(
      { update, view: sceneView({ route: areaRoute }) },
      given(enterRoute(init(), areaRoute).model),
      expect(role('link', { name: 'Classifiers' })).toExist(),
      expect(role('heading', { name: 'Classifier' })).toExist(),
      expectAll(skeletons).toHaveCount(3),
      expect(text('This classifier no longer exists')).not.toExist(),
    )
  })

  test('say when the classifier no longer exists, with a link to the list', () => {
    scene(
      { update, view: sceneView({ route: goneRoute }) },
      given(enterRoute(withLoaded([area]), goneRoute).model),
      expect(text('This classifier no longer exists')).toExist(),
      expect(role('link', { name: 'See all classifiers' })).toHaveAttr(
        'href',
        '/settings/classifiers',
      ),
      expect(role('link', { name: 'Classifiers' })).toExist(),
      expectAll(skeletons).toBeEmpty(),
    )
  })

  test('offer to try again when the list could not be read', () => {
    scene(
      { update, view: sceneView({ route: goneRoute }) },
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
      { update, view: sceneView({ route: newRoute }) },
      given(enterRoute(withLoaded([area]), newRoute).model),
      expect(text('Idle')).not.toExist(),
      expect(selector('[data-slot="item-group"]')).not.toExist(),
    )
  })
})

describe('the settings card', () => {
  const kev4b = 'onnx-community/kev-4b-ONNX'
  const modelSelect = role('combobox', { name: 'Decision model' })
  const business = role('textbox', { name: 'Your business' })
  const save = role('button', { name: 'Save' })

  const withSettings = (
    settings: AppSettings = DEFAULTS,
    maybeDownloaded: Option.Option<ReadonlyArray<string>> = Option.some([
      DEFAULT_DECISION_MODEL_ID,
      kev4b,
    ]),
  ): Model =>
    modifyFields(
      update(withLoaded([area]), Message.CompletedLoadSettings({ settings }))
        .model,
      { maybeDownloaded: () => maybeDownloaded },
    )

  test('is absent until the settings are read', () => {
    scene(
      { update, view: sceneView() },
      given(withLoaded([area])),
      expect(modelSelect).not.toExist(),
      expect(business).not.toExist(),
    )
  })

  test('offers the downloaded kev models and saves the one picked', () => {
    scene(
      { update, view: sceneView() },
      given(withSettings()),
      expect(modelSelect).toHaveValue(DEFAULT_DECISION_MODEL_ID),
      expectAll(all.role('option')).toHaveCount(2),
      expect(role('option', { name: 'kev 4B' })).toExist(),
      change(modelSelect, kev4b),
      Command.expectExact(
        SaveSettings({ settings: withDecisionModel(DEFAULTS, kev4b) }),
      ),
      expect(modelSelect).toBeDisabled(),
      Command.resolve(
        SaveSettings,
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
      given(withSettings(DEFAULTS, Option.some([]))),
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
      given(withSettings(DEFAULTS, Option.none())),
      expect(modelSelect).toBeDisabled(),
      expect(text(/Waiting for the engine/)).toExist(),
    )
  })

  test('the business description saves once it was changed', () => {
    scene(
      { update, view: sceneView() },
      given(withSettings()),
      expect(save).toBeDisabled(),
      typeInto(business, 'A dental clinic'),
      expect(save).not.toBeDisabled(),
      click(save),
      Command.expectExact(
        SaveSettings({
          settings: withBusinessDescription(DEFAULTS, 'A dental clinic'),
        }),
      ),
      Command.resolve(
        SaveSettings,
        Message.FailedSaveSettings({ reason: 'disk full' }),
      ),
      expect(text('The settings could not be saved')).toExist(),
      expect(text('disk full')).toExist(),
      Command.resolve(
        LoadSettings,
        Message.CompletedLoadSettings({ settings: DEFAULTS }),
      ),
    )
  })
})
