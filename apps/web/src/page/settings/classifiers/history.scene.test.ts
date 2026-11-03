import { Option } from 'effect'
import {
  Command,
  all,
  change,
  click,
  expect,
  expectAll,
  given,
  role,
  scene,
  text,
  withViewInputs,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import { FakeClient } from '@robotina/ai-transformers/testing'

import { EngineState } from '../../../ai/engine'
import { modelNotDownloaded } from '../../../classification/worker'
import { DEFAULT_DECISION_MODEL_ID } from '../../../domain/appSettings'
import * as ClassificationRun from '../../../domain/classificationRun'
import { ClassificationState } from '../../../domain/classificationState'
import { type Classifier, Kind } from '../../../domain/classifier'
import { type Target, targetKey } from '../../../domain/classifierFilter'
import { clock, longDate } from '../../../domain/messageTime'
import {
  Count,
  CountEligible,
  Distribution,
  LoadDistribution,
  Message,
  type Model,
  StartRun,
  StopRun,
  init,
  update,
  view,
} from './history'

const NOW = 1_700_000_000

const READY = EngineState.Ready({ runtime: FakeClient.defaultRuntime })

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
  updatedAt: NOW,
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
  updatedAt: NOW,
}

const sceneView = withViewInputs(view, {
  engine: READY,
  classification: ClassificationState.Idle(),
  toChatHref: (target: Target) => `/chat?target=${targetKey(target)}`,
})

const { DEFAULT_RANGE } = ClassificationRun

const makeRun = (total = 128): ClassificationRun.Run =>
  ClassificationRun.start({
    id: 'run-1',
    classifierId: area.id,
    range: DEFAULT_RANGE,
    nowSeconds: NOW,
    total,
  })

const counted = (count: number, classifier: Classifier = area): Model =>
  modifyFields(init(classifier).model, {
    count: () => Count.Counted({ count }),
  })

const running = (remaining = 86): Model =>
  modifyFields(counted(5), {
    maybeRun: () => Option.some(makeRun()),
    remaining: () => remaining,
  })

const finishedAt = NOW + 600

const afterRun = (
  distribution: Distribution,
  classifier: Classifier = area,
): Model =>
  modifyFields(counted(0, classifier), {
    maybeRun: () =>
      Option.some(ClassificationRun.finish(makeRun(), finishedAt)),
    distribution: () => distribution,
  })

const runButton = role('button', { name: 'Run' })

const stopButton = role('button', { name: 'Stop' })

describe('the range', () => {
  test('offers the last 7 days, the last 30 days and everything, on the current one', () => {
    scene(
      { update, view: sceneView() },
      given(counted(3)),
      expect(role('combobox', { name: 'Range' })).toExist(),
      expectAll(all.role('option')).toHaveCount(3),
      expect(role('option', { name: 'Last 7 days' })).toExist(),
      expect(role('option', { name: 'Last 30 days' })).toExist(),
      expect(role('option', { name: 'Everything' })).toExist(),
      expect(role('combobox', { name: 'Range' })).toHaveValue('days:7'),
    )
  })

  test('picking another counts it again', () => {
    scene(
      { update, view: sceneView() },
      given(counted(3)),
      change(role('combobox', { name: 'Range' }), 'all'),
      expect(text('Counting…')).toExist(),
      Command.expectExact(
        CountEligible({
          classifier: area,
          range: ClassificationRun.Range.All(),
        }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({
          range: ClassificationRun.Range.All(),
          count: 900,
        }),
      ),
      expect(text(/900 messages to score/)).toExist(),
      expect(role('combobox', { name: 'Range' })).toHaveValue('all'),
    )
  })
})

describe('the count', () => {
  test('shows a spinner while counting, and Run waits', () => {
    scene(
      { update, view: sceneView() },
      given(init(area).model),
      expect(role('status', { name: 'Counting messages' })).toExist(),
      expect(text('Counting…')).toExist(),
      expect(runButton).toBeDisabled(),
    )
  })

  test('says how many messages and how long they take', () => {
    scene(
      { update, view: sceneView() },
      given(counted(128)),
      expect(text('128 messages to score · about a minute')).toExist(),
      expect(runButton).toBeEnabled(),
    )
  })

  test('says one message in the singular', () => {
    scene(
      { update, view: sceneView() },
      given(counted(1)),
      expect(text('1 message to score · under a minute')).toExist(),
    )
  })

  test('says there is nothing to score, and Run waits', () => {
    scene(
      { update, view: sceneView() },
      given(counted(0)),
      expect(text('Nothing to score in this range')).toExist(),
      expect(runButton).toBeDisabled(),
    )
  })

  test('says why it could not count', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(init(area).model, {
          count: () =>
            Count.Failed({ reason: 'The database is not open yet.' }),
        }),
      ),
      expect(text('The database is not open yet.')).toExist(),
      expect(runButton).toBeDisabled(),
    )
  })
})

describe('the Run button', () => {
  test('is disabled while the engine is starting, with a note', () => {
    scene(
      {
        update,
        view: sceneView({ engine: EngineState.Starting() }),
      },
      given(counted(128)),
      expect(runButton).toBeDisabled(),
      expect(text('The engine is starting.')).toExist(),
    )
  })

  test('is disabled when the engine failed, with a note', () => {
    scene(
      {
        update,
        view: sceneView({ engine: EngineState.Failed({ reason: 'no gpu' }) }),
      },
      given(counted(128)),
      expect(runButton).toBeDisabled(),
      expect(text('The engine is not running.')).toExist(),
    )
  })

  test('is disabled while the classifier is off, with a note', () => {
    const off = modifyFields(area, { isEnabled: () => false })

    scene(
      { update, view: sceneView() },
      given(counted(128, off)),
      expect(runButton).toBeDisabled(),
      expect(text('Enable the classifier to score it')).toExist(),
    )
  })

  test('has no note when the classifier is on and the engine ready', () => {
    scene(
      { update, view: sceneView() },
      given(counted(128)),
      expect(text('Enable the classifier to score it')).not.toExist(),
      expect(text('The engine is starting.')).not.toExist(),
    )
  })

  test('starts the run when clicked, and shows the progress once it is queued', () => {
    scene(
      { update, view: sceneView() },
      given(counted(128)),
      click(runButton),
      expect(runButton).toBeDisabled(),
      Command.expectExact(StartRun({ classifier: area, range: DEFAULT_RANGE })),
      Command.resolve(
        StartRun,
        Message.CompletedStartRun({ run: makeRun(128) }),
      ),
      expect(text('0 of 128')).toExist(),
      expect(stopButton).toBeEnabled(),
    )
  })

  test('says so when the run could not be queued', () => {
    scene(
      { update, view: sceneView() },
      given(counted(128)),
      click(runButton),
      Command.resolve(
        StartRun,
        Message.FailedStartRun({ reason: 'The database is not open yet.' }),
      ),
      expect(text('Something went wrong')).toExist(),
      expect(text('The database is not open yet.')).toExist(),
      expect(runButton).toBeEnabled(),
    )
  })
})

describe('the worker status', () => {
  test('says Idle', () => {
    scene(
      { update, view: sceneView() },
      given(counted(3)),
      expect(text('Idle')).toExist(),
    )
  })

  test('links to the model when it is not downloaded', () => {
    scene(
      {
        update,
        view: sceneView({
          classification: ClassificationState.Off({
            reason: modelNotDownloaded(DEFAULT_DECISION_MODEL_ID),
          }),
        }),
      },
      given(counted(3)),
      expect(text('Off · kev 0.6B is not downloaded')).toExist(),
      expect(role('link', { name: 'Download kev 0.6B' })).toHaveAttr(
        'href',
        '/settings/models/decision',
      ),
    )
  })
})

describe('a run in progress', () => {
  test('shows how far it is, hides the count and disables Run', () => {
    scene(
      { update, view: sceneView() },
      given(running(86)),
      expect(text('Scoring')).toExist(),
      expect(text('42 of 128')).toExist(),
      expect(role('progressbar')).toHaveAttr('aria-valuenow', '42'),
      expect(stopButton).toBeEnabled(),
      expect(runButton).toBeDisabled(),
      expect(text(/to score/)).not.toExist(),
    )
  })

  test('shows what is done of the total as polled', () => {
    scene(
      { update, view: sceneView() },
      given(running(28)),
      expect(text('100 of 128')).toExist(),
      expect(role('progressbar')).toHaveAttr('aria-valuenow', '100'),
    )
  })

  test('stopping waits for the store and then shows the answers', () => {
    const stopped = ClassificationRun.stop(makeRun(), NOW + 120)

    scene(
      { update, view: sceneView() },
      given(running(86)),
      click(stopButton),
      expect(stopButton).toBeDisabled(),
      expect(role('status', { name: 'Stopping the run' })).toExist(),
      Command.expectExact(StopRun({ run: makeRun() })),
      Command.resolve(StopRun, Message.CompletedStopRun({ run: stopped })),
      expect(stopButton).not.toExist(),
      expect(
        text(
          `Last run: last 7 days, 128 messages, stopped ${longDate(NOW + 120)} ${clock(NOW + 120)}`,
        ),
      ).toExist(),
      Command.resolve(
        LoadDistribution,
        Message.CompletedLoadDistribution({ buckets: [] }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 86 }),
      ),
      expect(text('86 messages to score · about a minute')).toExist(),
    )
  })
})

describe('after a run', () => {
  const buckets: ReadonlyArray<ClassificationRun.Bucket> = [
    { label: 'ventas', count: 30 },
    { label: 'soporte', count: 10 },
  ]

  test('says what ran and when it finished', () => {
    scene(
      { update, view: sceneView() },
      given(afterRun(Distribution.Loaded({ buckets }))),
      expect(
        text(
          `Last run: last 7 days, 128 messages, finished ${longDate(finishedAt)} ${clock(finishedAt)}`,
        ),
      ).toExist(),
      expect(stopButton).not.toExist(),
    )
  })

  test('shows a skeleton while the answers load', () => {
    scene(
      { update, view: sceneView() },
      given(afterRun(Distribution.Loading())),
      expect(role('status', { name: 'Loading the answers' })).toExist(),
      expectAll(all.selector('[data-slot="skeleton"]')).toHaveCount(3),
    )
  })

  test('lists every answer with its count and share, linking to the chats with it', () => {
    scene(
      { update, view: sceneView() },
      given(afterRun(Distribution.Loaded({ buckets }))),
      expectAll(all.role('listitem')).toHaveCount(2),
      expect(role('link', { name: /ventas/ })).toHaveAttr(
        'href',
        '/chat?target=label:ventas',
      ),
      expect(role('link', { name: /soporte/ })).toHaveAttr(
        'href',
        '/chat?target=label:soporte',
      ),
      expect(
        within(role('link', { name: /ventas/ }), text('30 · 75%')),
      ).toExist(),
      expect(
        within(role('link', { name: /soporte/ }), text('10 · 25%')),
      ).toExist(),
    )
  })

  test('links the levels of a scale to "or above", the highest on its own', () => {
    scene(
      { update, view: sceneView() },
      given(
        afterRun(
          Distribution.Loaded({
            buckets: [
              { label: 'calm', count: 5 },
              { label: 'upset', count: 3 },
              { label: 'furious', count: 2 },
            ],
          }),
          mood,
        ),
      ),
      expect(role('link', { name: /calm/ })).toHaveAttr(
        'href',
        '/chat?target=atLeast:calm',
      ),
      expect(role('link', { name: /upset/ })).toHaveAttr(
        'href',
        '/chat?target=atLeast:upset',
      ),
      expect(role('link', { name: /furious/ })).toHaveAttr(
        'href',
        '/chat?target=label:furious',
      ),
    )
  })

  test('says there are no verdicts when every count is zero', () => {
    scene(
      { update, view: sceneView() },
      given(
        afterRun(
          Distribution.Loaded({
            buckets: [
              { label: 'ventas', count: 0 },
              { label: 'soporte', count: 0 },
            ],
          }),
        ),
      ),
      expect(text('No verdicts in this range yet.')).toExist(),
      expectAll(all.role('link')).toHaveCount(0),
    )
  })

  test('says why the answers could not be read', () => {
    scene(
      { update, view: sceneView() },
      given(
        afterRun(
          Distribution.Failed({ reason: 'The database is not open yet.' }),
        ),
      ),
      expect(text('The answers could not be counted')).toExist(),
      expect(text('The database is not open yet.')).toExist(),
    )
  })

  test('says nothing about a last run when there was none', () => {
    scene(
      { update, view: sceneView() },
      given(counted(3)),
      expect(text(/Last run/)).not.toExist(),
    )
  })
})

describe('the notice', () => {
  test('shows the failure and goes away when dismissed', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(counted(3), {
          maybeNotice: () => Option.some('The disk is full.'),
        }),
      ),
      expect(text('Something went wrong')).toExist(),
      expect(text('The disk is full.')).toExist(),
      click(role('button', { name: 'Dismiss' })),
      expect(text('Something went wrong')).not.toExist(),
      expect(text('The disk is full.')).not.toExist(),
    )
  })
})
