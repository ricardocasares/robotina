import { Option } from 'effect'
import {
  Command,
  all,
  change,
  expect,
  expectAll,
  given,
  nth,
  role,
  scene,
  text,
  withViewInputs,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as ClassificationRun from '../../domain/classificationRun'
import { ClassificationState } from '../../domain/classificationState'
import { type Classifier, Kind } from '../../domain/classifier'
import { Target } from '../../domain/classifierFilter'
import { Link } from '../../domain/session'
import { chatFilteredHref } from '../../route'
import { DatabaseState } from '../../whatsapp/database'
import {
  LoadAnswers,
  Message,
  type Model,
  Results,
  init,
  update,
  view,
} from './page'

const READY_DATABASE = DatabaseState.Ready({ link: Link.Unlinked() })

const sceneView = withViewInputs(view, {
  database: READY_DATABASE,
  classification: ClassificationState.Idle(),
})

const option = (label: string) => ({
  label,
  maybeDescription: Option.none<string>(),
})

const classifier = (
  id: string,
  name: string,
  kind: typeof Kind.Type,
): Classifier => ({
  id,
  name,
  question: `The question of ${name}`,
  kind,
  isEnabled: true,
  showsInChat: true,
  hue: 200,
  version: 1,
  updatedAt: 1_700_000_000,
})

const urgent = classifier(
  'urgent',
  'Urgente',
  Kind.YesNo({
    maybeYes: Option.none<string>(),
    maybeNo: Option.none<string>(),
  }),
)

const area = classifier(
  'area',
  'Área',
  Kind.Choice({ options: [option('ventas'), option('soporte')] }),
)

const answers: ReadonlyArray<ClassificationRun.Answers> = [
  {
    classifierId: 'urgent',
    buckets: [
      { label: 'yes', count: 1 },
      { label: 'no', count: 3 },
    ],
  },
  {
    classifierId: 'area',
    buckets: [
      { label: 'ventas', count: 30 },
      { label: 'soporte', count: 10 },
    ],
  },
]

const loaded = (
  classifiers: ReadonlyArray<Classifier>,
  read: ReadonlyArray<ClassificationRun.Answers> = answers,
): Model =>
  modifyFields(init(), {
    results: () => Results.Loaded({ classifiers, answers: read }),
  })

const switchedOff = (off: Classifier): Classifier =>
  modifyFields(off, { isEnabled: () => false })

const rangeSelect = role('combobox', { name: 'Messages from' })

const cards = all.selector('[data-slot="card"]')

const card = (index: number) => nth(cards, index)

describe('the grid', () => {
  test('has one card per enabled classifier, by name, with its question and how many answered', () => {
    scene(
      { update, view: sceneView() },
      given(
        loaded([
          urgent,
          area,
          switchedOff(classifier('off', 'Off', urgent.kind)),
        ]),
      ),
      expect(role('heading', { name: 'Dashboard' })).toExist(),
      expectAll(cards).toHaveCount(2),
      expect(card(0)).toContainText('Área'),
      expect(card(0)).toContainText('The question of Área'),
      expect(within(card(0), text('40 answers'))).toExist(),
      expect(card(1)).toContainText('Urgente'),
      expect(within(card(1), text('4 answers'))).toExist(),
    )
  })

  test('links each answer to the chats that got it', () => {
    scene(
      { update, view: sceneView() },
      given(loaded([urgent, area])),
      expect(within(card(0), text('30 · 75%'))).toExist(),
      expect(within(card(0), role('link', { name: /ventas/ }))).toHaveAttr(
        'href',
        chatFilteredHref('area', Target.Label({ label: 'ventas' })),
      ),
      expect(within(card(1), role('link', { name: /yes/ }))).toHaveAttr(
        'href',
        chatFilteredHref('urgent', Target.Label({ label: 'yes' })),
      ),
    )
  })

  test('says a classifier has no answers yet', () => {
    scene(
      { update, view: sceneView() },
      given(loaded([urgent], [])),
      expect(within(card(0), text('No answers yet.'))).toExist(),
      expect(within(card(0), text('0 answers'))).toExist(),
    )
  })

  test('says where the answering stands', () => {
    scene(
      {
        update,
        view: withViewInputs(view, {
          database: READY_DATABASE,
          classification: ClassificationState.Working({ pending: 7 }),
        })(),
      },
      given(loaded([urgent])),
      expect(text('Answering messages · 7 to go')).toExist(),
    )
  })
})

describe('the range', () => {
  test('starts at the default and reads the one chosen', () => {
    const all30 = ClassificationRun.Range.Days({ days: 30 })

    scene(
      { update, view: sceneView() },
      given(loaded([urgent])),
      expect(rangeSelect).toHaveValue(
        ClassificationRun.rangeKey(ClassificationRun.DEFAULT_RANGE),
      ),
      change(rangeSelect, ClassificationRun.rangeKey(all30)),
      Command.expectExact(LoadAnswers({ range: all30 })),
      expect(role('status', { name: 'Loading the answers' })).toExist(),
      expect(rangeSelect).toHaveValue(ClassificationRun.rangeKey(all30)),
      Command.resolve(
        LoadAnswers,
        Message.CompletedLoadAnswers({
          range: all30,
          classifiers: [urgent],
          answers,
        }),
      ),
      expectAll(cards).toHaveCount(1),
    )
  })
})

describe('with nothing to show', () => {
  test('loading shows placeholders and the range', () => {
    scene(
      { update, view: sceneView() },
      given(init()),
      expect(role('status', { name: 'Loading the answers' })).toExist(),
      expect(rangeSelect).toExist(),
      expectAll(cards).toHaveCount(0),
    )
  })

  test('no classifier offers to define one, with no range to pick', () => {
    scene(
      { update, view: sceneView() },
      given(loaded([])),
      expect(text('No classifiers yet')).toExist(),
      expect(role('link', { name: 'Define your first classifier' })).toHaveAttr(
        'href',
        '/classifiers/new',
      ),
      expect(rangeSelect).not.toExist(),
    )
  })

  test('every classifier off links to them, with no range to pick', () => {
    scene(
      { update, view: sceneView() },
      given(loaded([switchedOff(urgent)])),
      expect(text('Every classifier is off')).toExist(),
      expect(role('link', { name: 'Go to your classifiers' })).toHaveAttr(
        'href',
        '/classifiers',
      ),
      expect(rangeSelect).not.toExist(),
    )
  })

  test('a failed read says why and keeps the range to try another', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(init(), {
          results: () => Results.Failed({ reason: 'disk full' }),
        }),
      ),
      expect(text('The answers could not be read')).toExist(),
      expect(text('disk full')).toExist(),
      expect(rangeSelect).toExist(),
    )
  })

  test('a database that failed to open says why, whatever was read', () => {
    scene(
      {
        update,
        view: withViewInputs(view, {
          database: DatabaseState.Failed({ reason: 'no IndexedDB' }),
          classification: ClassificationState.Idle(),
        })(),
      },
      given(loaded([urgent])),
      expect(text('The database could not be opened')).toExist(),
      expect(text('no IndexedDB')).toExist(),
      expect(rangeSelect).not.toExist(),
      expectAll(cards).toHaveCount(0),
    )
  })
})
