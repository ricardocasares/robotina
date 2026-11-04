import { Option } from 'effect'
import {
  Command,
  Subscription,
  all,
  change,
  click,
  expect,
  expectAll,
  filter,
  given,
  nth,
  role,
  scene,
  text,
  withViewInputs,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, expect as expectValue, test } from 'vitest'

import { FakeClient } from '@robotina/ai-transformers/testing'

import { EngineState } from '../../ai/engine'
import { modelNotDownloaded } from '../../classification/worker'
import { DEFAULT_DECISION_MODEL_ID } from '../../domain/appSettings'
import * as ClassificationRun from '../../domain/classificationRun'
import { ClassificationState } from '../../domain/classificationState'
import {
  type Classifier,
  type ClassifierId,
  Kind,
} from '../../domain/classifier'
import { answerHue } from '../../domain/classifierColor'
import { type Target, targetKey } from '../../domain/classifierFilter'
import { clock, longDate } from '../../domain/messageTime'
import {
  Count,
  CountEligible,
  FinishRun,
  LoadResults,
  Message,
  type Model,
  Results,
  StartRun,
  StopRun,
  init,
  receiveClassifiers,
  update,
  view,
} from './history'

const NOW = 1_700_000_000

const READY = EngineState.Ready({ runtime: FakeClient.defaultRuntime })

const option = (label: string) => ({
  label,
  maybeDescription: Option.none<string>(),
})

const yesNo = Kind.YesNo({
  maybeYes: Option.none<string>(),
  maybeNo: Option.none<string>(),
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
  hue: 120,
  version: 1,
  updatedAt: NOW,
}

const urgent: Classifier = {
  id: 'urgent',
  name: 'Urgente',
  question: 'Does message need an answer today?',
  kind: yesNo,
  isEnabled: true,
  showsInChat: true,
  hue: 200,
  version: 1,
  updatedAt: NOW,
}

const needsHuman: Classifier = {
  id: 'needs-human',
  name: 'Necesita persona',
  question: 'Does message need someone from the team?',
  kind: yesNo,
  isEnabled: true,
  showsInChat: true,
  hue: 200,
  version: 1,
  updatedAt: NOW,
}

const quiet: Classifier = {
  id: 'quiet',
  name: 'Silencio',
  question: 'Is message a greeting?',
  kind: yesNo,
  isEnabled: false,
  showsInChat: true,
  hue: 200,
  version: 1,
  updatedAt: NOW,
}

const ENABLED: ReadonlyArray<Classifier> = [area, mood]

const switchedOff = (classifier: Classifier): Classifier =>
  modifyFields(classifier, { isEnabled: () => false })

const chatHref = (classifierId: ClassifierId, target: Target): string =>
  `/chat?classifier=${classifierId}&target=${targetKey(target)}`

const sceneView = withViewInputs(view, {
  engine: READY,
  classification: ClassificationState.Idle(),
  toChatHref: chatHref,
})

const { DEFAULT_RANGE } = ClassificationRun

const ALL = ClassificationRun.Range.All()

const makeRun = (total = 128): ClassificationRun.Run =>
  ClassificationRun.start({
    id: 'run-1',
    range: DEFAULT_RANGE,
    nowSeconds: NOW,
    total,
  })

const areaAnswers: ClassificationRun.Answers = {
  classifierId: 'area',
  buckets: [
    { label: 'ventas', count: 30 },
    { label: 'soporte', count: 10 },
  ],
}

const moodAnswers: ClassificationRun.Answers = {
  classifierId: 'mood',
  buckets: [
    { label: 'calm', count: 5 },
    { label: 'upset', count: 3 },
    { label: 'furious', count: 2 },
  ],
}

const counted = (
  count: number,
  classifiers: ReadonlyArray<Classifier> = ENABLED,
): Model =>
  modifyFields(init(classifiers).model, {
    count: () => Count.Counted({ count }),
  })

const withResults = (
  current: Model,
  results: ReadonlyArray<ClassificationRun.Answers>,
): Model =>
  modifyFields(current, { results: () => Results.Loaded({ results }) })

const answered = (
  classifiers: ReadonlyArray<Classifier> = ENABLED,
  results: ReadonlyArray<ClassificationRun.Answers> = [
    areaAnswers,
    moodAnswers,
  ],
): Model => withResults(counted(0, classifiers), results)

const running = (remaining = 86): Model =>
  modifyFields(answered(), {
    maybeRun: () => Option.some(makeRun()),
    remaining: () => remaining,
  })

const finishedAt = NOW + 600

const afterRun = (): Model =>
  modifyFields(answered(), {
    maybeRun: () =>
      Option.some(ClassificationRun.finish(makeRun(), finishedAt)),
  })

const answerButton = (count = 128) =>
  role('button', { name: `Answer ${count} messages` })

const anyAnswerButton = role('button', { name: /^Answer / })

const stopButton = role('button', { name: 'Stop' })

const rangeSelect = role('combobox', { name: 'Messages from' })

const cards = all.selector('[data-slot="card"]')

const card = (index: number) => nth(cards, index)

describe('the page', () => {
  test('says what it is for', () => {
    scene(
      { update, view: sceneView() },
      given(counted(3)),
      expect(role('heading', { name: 'Test with history' })).toExist(),
      expect(
        text('See how your classifiers answer the messages you already have.'),
      ).toExist(),
    )
  })
})

describe('without a classifier to answer with', () => {
  test('offers to define the first one when there is none, and shows nothing else', () => {
    scene(
      { update, view: sceneView() },
      given(init([]).model),
      expect(text('Define a classifier first')).toExist(),
      expect(role('link', { name: 'Define a classifier' })).toHaveAttr(
        'href',
        '/classifiers/new',
      ),
      expect(rangeSelect).not.toExist(),
      expect(anyAnswerButton).not.toExist(),
      expect(text('Counting…')).not.toExist(),
      expectAll(cards).toHaveCount(0),
    )
  })

  test('says every classifier is off, and links to them, when all are', () => {
    scene(
      { update, view: sceneView() },
      given(init([switchedOff(area), quiet]).model),
      expect(text('Every classifier is off')).toExist(),
      expect(role('link', { name: 'Go to your classifiers' })).toHaveAttr(
        'href',
        '/classifiers',
      ),
      expect(text('Define a classifier first')).not.toExist(),
      expect(rangeSelect).not.toExist(),
      expect(anyAnswerButton).not.toExist(),
      expectAll(cards).toHaveCount(0),
    )
  })

  test('turns into the empty state when the last classifier is switched off while shown', () => {
    scene(
      { update, view: sceneView() },
      given(
        receiveClassifiers(answered(), [switchedOff(area), switchedOff(mood)]),
      ),
      expect(text('Every classifier is off')).toExist(),
      expectAll(cards).toHaveCount(0),
    )
  })
})

describe('the range', () => {
  test('offers the last 7 days, the last 30 days and everything, on the current one', () => {
    scene(
      { update, view: sceneView() },
      given(counted(3)),
      expect(rangeSelect).toExist(),
      expectAll(all.role('option')).toHaveCount(3),
      expect(role('option', { name: 'Last 7 days' })).toExist(),
      expect(role('option', { name: 'Last 30 days' })).toExist(),
      expect(role('option', { name: 'Everything' })).toExist(),
      expect(rangeSelect).toHaveValue('days:7'),
    )
  })

  test('picking another counts it and reads its answers for the classifiers that are on', () => {
    scene(
      { update, view: sceneView() },
      given(answered()),
      change(rangeSelect, 'all'),
      expect(text('Counting…')).toExist(),
      expect(role('status', { name: 'Loading the answers' })).toExist(),
      expectAll(cards).toHaveCount(0),
      Command.expectExact(
        CountEligible({ classifiers: ENABLED, range: ALL }),
        LoadResults({ classifiers: ENABLED, range: ALL }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: ALL, count: 900 }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: ALL,
          results: [areaAnswers, moodAnswers],
        }),
      ),
      expect(anyAnswerButton).toHaveText('Answer 900 messages'),
      expectAll(cards).toHaveCount(2),
      expect(rangeSelect).toHaveValue('all'),
    )
  })

  test('answers of the range left behind do not show once another is picked', () => {
    scene(
      { update, view: sceneView() },
      given(counted(5)),
      change(rangeSelect, 'all'),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 5 }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: [areaAnswers],
        }),
      ),
      expect(text('Counting…')).toExist(),
      expect(anyAnswerButton).not.toExist(),
      expect(role('status', { name: 'Loading the answers' })).toExist(),
      expectAll(cards).toHaveCount(0),
    )
  })
})

describe('what has no answer yet', () => {
  test('shows a spinner while counting, and no button yet', () => {
    scene(
      { update, view: sceneView() },
      given(init(ENABLED).model),
      expect(role('status', { name: 'Counting messages' })).toExist(),
      expect(text('Counting…')).toExist(),
      expect(anyAnswerButton).not.toExist(),
    )
  })

  test('offers to answer them, saying how many and how long it takes', () => {
    scene(
      { update, view: sceneView() },
      given(counted(240)),
      expect(answerButton(240)).toBeEnabled(),
      expect(
        text('About 2 minutes. You can leave this page; it keeps going.'),
      ).toExist(),
      expect(text('Counting…')).not.toExist(),
    )
  })

  test('says one message in the singular', () => {
    scene(
      { update, view: sceneView() },
      given(counted(1)),
      expect(role('button', { name: 'Answer 1 message' })).toBeEnabled(),
      expect(
        text('Under a minute. You can leave this page; it keeps going.'),
      ).toExist(),
    )
  })

  test('says every message has an answer, with no button, when none is left', () => {
    scene(
      { update, view: sceneView() },
      given(counted(0)),
      expect(text('Every message in this range has an answer.')).toExist(),
      expect(anyAnswerButton).not.toExist(),
    )
  })

  test('says the range holds no message when there is nothing to answer and no answer either', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(counted(0), {
          results: () =>
            Results.Loaded({
              results: [
                {
                  classifierId: area.id,
                  buckets: [{ label: 'yes', count: 0 }],
                },
              ],
            }),
        }),
      ),
      expect(text('There are no messages in this range yet.')).toExist(),
      expect(text('Every message in this range has an answer.')).not.toExist(),
    )
  })

  test('says why it could not count, with no button', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(init(ENABLED).model, {
          count: () =>
            Count.Failed({ reason: 'The database is not open yet.' }),
        }),
      ),
      expect(text('The database is not open yet.')).toExist(),
      expect(anyAnswerButton).not.toExist(),
    )
  })
})

describe('the engine', () => {
  test('keeps the button disabled while it is starting, and says so', () => {
    scene(
      { update, view: sceneView({ engine: EngineState.Starting() }) },
      given(counted(128)),
      expect(answerButton()).toBeDisabled(),
      expect(text('The engine is starting.')).toExist(),
      expect(text(/You can leave this page/)).not.toExist(),
    )
  })

  test('keeps the button disabled when it failed, and says so', () => {
    scene(
      {
        update,
        view: sceneView({ engine: EngineState.Failed({ reason: 'no gpu' }) }),
      },
      given(counted(128)),
      expect(answerButton()).toBeDisabled(),
      expect(text('The engine is not running.')).toExist(),
    )
  })

  test('says nothing of it when every message has an answer', () => {
    scene(
      { update, view: sceneView({ engine: EngineState.Starting() }) },
      given(counted(0)),
      expect(text('The engine is starting.')).not.toExist(),
      expect(text('Every message in this range has an answer.')).toExist(),
    )
  })

  test('has no note when it is ready', () => {
    scene(
      { update, view: sceneView() },
      given(counted(128)),
      expect(answerButton()).toBeEnabled(),
      expect(text('The engine is starting.')).not.toExist(),
      expect(text('The engine is not running.')).not.toExist(),
    )
  })
})

describe('answering them', () => {
  test('asks the enabled classifiers when clicked, and shows the progress once queued', () => {
    scene(
      { update, view: sceneView() },
      given(counted(128)),
      click(answerButton()),
      expect(answerButton()).toBeDisabled(),
      Command.expectExact(
        StartRun({ classifiers: ENABLED, range: DEFAULT_RANGE }),
      ),
      Command.resolve(
        StartRun,
        Message.CompletedStartRun({ run: makeRun(128) }),
      ),
      expect(text('Answering')).toExist(),
      expect(text('0 of 128')).toExist(),
      expect(stopButton).toBeEnabled(),
      expect(anyAnswerButton).not.toExist(),
    )
  })

  test('leaves a classifier that is off out of it', () => {
    scene(
      { update, view: sceneView() },
      given(counted(128, [area, quiet, urgent])),
      click(answerButton()),
      Command.expectExact(
        StartRun({ classifiers: [area, urgent], range: DEFAULT_RANGE }),
      ),
      Command.resolve(
        StartRun,
        Message.CompletedStartRun({ run: makeRun(128) }),
      ),
    )
  })

  test('says so when it could not be queued, and can be tried again', () => {
    scene(
      { update, view: sceneView() },
      given(counted(128)),
      click(answerButton()),
      Command.resolve(
        StartRun,
        Message.FailedStartRun({ reason: 'The database is not open yet.' }),
      ),
      expect(text('Something went wrong')).toExist(),
      expect(text('The database is not open yet.')).toExist(),
      expect(answerButton()).toBeEnabled(),
    )
  })
})

describe('where the answering stands', () => {
  test('says it is up to date', () => {
    scene(
      { update, view: sceneView() },
      given(counted(3)),
      expect(
        text('Up to date. New messages are answered as they arrive.'),
      ).toExist(),
    )
  })

  test('says how many are still to go while the worker answers', () => {
    scene(
      {
        update,
        view: sceneView({
          classification: ClassificationState.Working({ pending: 12 }),
        }),
      },
      given(counted(3)),
      expect(text('Answering messages · 12 to go')).toExist(),
    )
  })

  test('links to the model it needs when it is not downloaded', () => {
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
      expect(text('kev 0.6B is not downloaded')).toExist(),
      expect(role('link', { name: 'Download kev 0.6B' })).toHaveAttr(
        'href',
        '/settings/models/decision',
      ),
    )
  })

  test('says what stopped it, when it failed', () => {
    scene(
      {
        update,
        view: sceneView({
          classification: ClassificationState.Failed({ reason: 'No memory.' }),
        }),
      },
      given(counted(3)),
      expect(text('Robotina stopped answering messages')).toExist(),
      expect(text('No memory.')).toExist(),
    )
  })

  test('is not shown with no classifier to answer with', () => {
    scene(
      { update, view: sceneView() },
      given(init([]).model),
      expect(
        text('Up to date. New messages are answered as they arrive.'),
      ).not.toExist(),
    )
  })
})

describe('a run in progress', () => {
  test('shows how far it is and takes the offer away', () => {
    scene(
      { update, view: sceneView() },
      given(running(86)),
      expect(text('Answering')).toExist(),
      expect(text('42 of 128')).toExist(),
      expect(role('progressbar', { name: /Answering/ })).toHaveAttr(
        'aria-valuenow',
        '42',
      ),
      expect(stopButton).toBeEnabled(),
      expect(anyAnswerButton).not.toExist(),
      expect(text('Every message in this range has an answer.')).not.toExist(),
      expect(text(/Last run/)).not.toExist(),
    )
  })

  test('shows what is done of the total as polled', () => {
    scene(
      { update, view: sceneView() },
      given(running(28)),
      expect(text('100 of 128')).toExist(),
    )
  })

  test('keeps showing the answers already given', () => {
    scene(
      { update, view: sceneView() },
      given(running(86)),
      expectAll(cards).toHaveCount(2),
    )
  })

  test('each change of what is left reads the answers again, and the bars fill up in place', () => {
    const fuller: ClassificationRun.Answers = {
      classifierId: 'area',
      buckets: [
        { label: 'ventas', count: 36 },
        { label: 'soporte', count: 12 },
      ],
    }

    scene(
      { update, view: sceneView() },
      given(running(86)),
      expect(within(card(1), text('40 answers'))).toExist(),
      Subscription.emit(
        Message.ChangedRemaining({ runId: 'run-1', remaining: 60 }),
      ),
      expect(text('68 of 128')).toExist(),
      expect(role('status', { name: 'Loading the answers' })).not.toExist(),
      expectAll(cards).toHaveCount(2),
      expect(within(card(1), text('40 answers'))).toExist(),
      Command.expectExact(
        LoadResults({ classifiers: ENABLED, range: DEFAULT_RANGE }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: [fuller, moodAnswers],
        }),
      ),
      expectAll(cards).toHaveCount(2),
      expect(within(card(1), text('48 answers'))).toExist(),
      expect(
        within(role('link', { name: /ventas/ }), text('36 · 75%')),
      ).toExist(),
      expect(stopButton).toBeEnabled(),
    )
  })

  test('a read that fails during the run leaves the answers showing', () => {
    scene(
      { update, view: sceneView() },
      given(running(86)),
      Subscription.emit(
        Message.ChangedRemaining({ runId: 'run-1', remaining: 60 }),
      ),
      Command.resolve(
        LoadResults,
        Message.FailedLoadResults({
          range: DEFAULT_RANGE,
          reason: 'The disk is full.',
        }),
      ),
      expectAll(cards).toHaveCount(2),
      expect(within(card(1), text('40 answers'))).toExist(),
      expect(text('The disk is full.')).not.toExist(),
    )
  })

  test('the last answer reads and finishes the run without the answers going away', () => {
    scene(
      { update, view: sceneView() },
      given(running(1)),
      Subscription.emit(
        Message.ChangedRemaining({ runId: 'run-1', remaining: 0 }),
      ),
      expectAll(cards).toHaveCount(2),
      Command.expectExact(
        LoadResults({ classifiers: ENABLED, range: DEFAULT_RANGE }),
        FinishRun({ run: makeRun() }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: [areaAnswers, moodAnswers],
        }),
      ),
      Command.resolve(
        FinishRun,
        Message.CompletedFinishRun({
          run: ClassificationRun.finish(makeRun(), finishedAt),
        }),
      ),
      expectAll(cards).toHaveCount(2),
      expect(role('status', { name: 'Loading the answers' })).not.toExist(),
      expect(stopButton).not.toExist(),
      Command.expectExact(
        CountEligible({ classifiers: ENABLED, range: DEFAULT_RANGE }),
        LoadResults({ classifiers: ENABLED, range: DEFAULT_RANGE }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 0 }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: [areaAnswers, moodAnswers],
        }),
      ),
      expectAll(cards).toHaveCount(2),
    )
  })

  test('stopping waits for the store, then counts and reads the answers again', () => {
    const stopped = ClassificationRun.stop(makeRun(), NOW + 120)

    scene(
      { update, view: sceneView() },
      given(running(86)),
      click(stopButton),
      expect(stopButton).toBeDisabled(),
      expect(role('status', { name: 'Stopping' })).toExist(),
      Command.expectExact(StopRun({ run: makeRun() })),
      Command.resolve(StopRun, Message.CompletedStopRun({ run: stopped })),
      expect(stopButton).not.toExist(),
      expect(
        text(
          `Last run: last 7 days, 128 messages, stopped ${longDate(NOW + 120)} ${clock(NOW + 120)}`,
        ),
      ).toExist(),
      expect(text('Counting…')).toExist(),
      expectAll(cards).toHaveCount(2),
      expect(role('status', { name: 'Loading the answers' })).not.toExist(),
      Command.expectExact(
        CountEligible({ classifiers: ENABLED, range: DEFAULT_RANGE }),
        LoadResults({ classifiers: ENABLED, range: DEFAULT_RANGE }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 86 }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: [areaAnswers, moodAnswers],
        }),
      ),
      expect(answerButton(86)).toBeEnabled(),
      expectAll(cards).toHaveCount(2),
    )
  })

  test('says so when it could not be stopped', () => {
    scene(
      { update, view: sceneView() },
      given(running(86)),
      click(stopButton),
      Command.resolve(
        StopRun,
        Message.FailedStopRun({ reason: 'The disk is full.' }),
      ),
      expect(text('The disk is full.')).toExist(),
      expect(stopButton).toBeEnabled(),
    )
  })
})

describe('after a run', () => {
  test('says what ran and when it finished', () => {
    scene(
      { update, view: sceneView() },
      given(afterRun()),
      expect(
        text(
          `Last run: last 7 days, 128 messages, finished ${longDate(finishedAt)} ${clock(finishedAt)}`,
        ),
      ).toExist(),
      expect(stopButton).not.toExist(),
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

describe('the answers', () => {
  test('shows a skeleton while they load', () => {
    scene(
      { update, view: sceneView() },
      given(init(ENABLED).model),
      expect(role('status', { name: 'Loading the answers' })).toExist(),
      expectAll(all.selector('[data-slot="skeleton"]')).toHaveCount(3),
      expectAll(cards).toHaveCount(0),
    )
  })

  test('has a card for each classifier that is on, by name, and none for one that is off', () => {
    scene(
      { update, view: sceneView() },
      given(answered([area, quiet, mood], [areaAnswers, moodAnswers])),
      expectAll(cards).toHaveCount(2),
      expect(card(0)).toContainText('Ánimo'),
      expect(card(1)).toContainText('Área'),
      expect(text('Silencio')).not.toExist(),
    )
  })

  test('names the classifier, asks its question and counts its answers', () => {
    scene(
      { update, view: sceneView() },
      given(answered()),
      expect(within(card(1), text('Área'))).toExist(),
      expect(
        within(card(1), text('Which part of the business is message for?')),
      ).toExist(),
      expect(within(card(1), text('40 answers'))).toExist(),
      expect(within(card(0), text('10 answers'))).toExist(),
    )
  })

  test('says one answer in the singular', () => {
    scene(
      { update, view: sceneView() },
      given(
        answered(
          [area],
          [{ classifierId: 'area', buckets: [{ label: 'ventas', count: 1 }] }],
        ),
      ),
      expect(within(card(0), text('1 answer'))).toExist(),
    )
  })

  test('puts a dot of its own hue on each classifier, none on the list of answers', () => {
    scene(
      { update, view: sceneView() },
      given(answered()),
      expectAll(all.selector('[data-slot="tint-dot"]')).toHaveCount(2),
      expect(nth(all.selector('[data-slot="tint-dot"]'), 0)).toHaveStyle(
        '--tint-hue',
        `${mood.hue}`,
      ),
      expect(nth(all.selector('[data-slot="tint-dot"]'), 1)).toHaveStyle(
        '--tint-hue',
        `${area.hue}`,
      ),
      expectAll(all.selector('ul[data-tint]')).toHaveCount(0),
    )
  })

  test('lists every answer with its count and share, linking to the chats with it', () => {
    scene(
      { update, view: sceneView() },
      given(answered([area], [areaAnswers])),
      expectAll(all.role('listitem')).toHaveCount(2),
      expect(role('link', { name: /ventas/ })).toHaveAttr(
        'href',
        '/chat?classifier=area&target=label:ventas',
      ),
      expect(role('link', { name: /soporte/ })).toHaveAttr(
        'href',
        '/chat?classifier=area&target=label:soporte',
      ),
      expect(
        within(role('link', { name: /ventas/ }), text('30 · 75%')),
      ).toExist(),
      expect(
        within(role('link', { name: /soporte/ }), text('10 · 25%')),
      ).toExist(),
    )
  })

  test('draws each bar in the tint of its answer', () => {
    const answerRow = (label: string) =>
      nth(filter(all.selector('li[data-tint]'), { hasText: label }), 0)

    scene(
      { update, view: sceneView() },
      given(answered([area], [areaAnswers])),
      expectAll(all.selector('li[data-tint] .bg-tint')).toHaveCount(2),
      expect(answerRow('ventas')).toHaveStyle(
        '--tint-hue',
        `${answerHue(area, 'ventas')}`,
      ),
      expect(answerRow('soporte')).toHaveStyle(
        '--tint-hue',
        `${answerHue(area, 'soporte')}`,
      ),
    )

    expectValue(answerHue(area, 'ventas')).not.toBe(answerHue(area, 'soporte'))
  })

  test('links the levels of a scale to "or above", the highest on its own', () => {
    scene(
      { update, view: sceneView() },
      given(answered([mood], [moodAnswers])),
      expect(role('link', { name: /calm/ })).toHaveAttr(
        'href',
        '/chat?classifier=mood&target=atLeast:calm',
      ),
      expect(role('link', { name: /upset/ })).toHaveAttr(
        'href',
        '/chat?classifier=mood&target=atLeast:upset',
      ),
      expect(role('link', { name: /furious/ })).toHaveAttr(
        'href',
        '/chat?classifier=mood&target=label:furious',
      ),
    )
  })

  test('links the same answer of two classifiers to its own chats', () => {
    const both: ReadonlyArray<ClassificationRun.Answers> = [
      {
        classifierId: 'urgent',
        buckets: [
          { label: 'yes', count: 4 },
          { label: 'no', count: 6 },
        ],
      },
      {
        classifierId: 'needs-human',
        buckets: [
          { label: 'yes', count: 1 },
          { label: 'no', count: 9 },
        ],
      },
    ]

    scene(
      { update, view: sceneView() },
      given(answered([urgent, needsHuman], both)),
      expect(card(0)).toContainText('Necesita persona'),
      expect(card(1)).toContainText('Urgente'),
      expect(within(card(0), role('link', { name: /yes/ }))).toHaveAttr(
        'href',
        '/chat?classifier=needs-human&target=label:yes',
      ),
      expect(within(card(1), role('link', { name: /yes/ }))).toHaveAttr(
        'href',
        '/chat?classifier=urgent&target=label:yes',
      ),
      expect(within(card(0), role('link', { name: /no/ }))).toHaveAttr(
        'href',
        '/chat?classifier=needs-human&target=label:no',
      ),
      expect(within(card(1), text('4 · 40%'))).toExist(),
      expect(within(card(0), text('1 · 10%'))).toExist(),
    )
  })

  test('says a classifier has no answers in the range yet when every count is zero', () => {
    scene(
      { update, view: sceneView() },
      given(
        answered(
          [area],
          [
            {
              classifierId: 'area',
              buckets: [
                { label: 'ventas', count: 0 },
                { label: 'soporte', count: 0 },
              ],
            },
          ],
        ),
      ),
      expect(text('No answers in this range yet.')).toExist(),
      expect(within(card(0), text('0 answers'))).toExist(),
      expectAll(all.role('link')).toHaveCount(0),
    )
  })

  test('says so for the classifier with no answer while the others show theirs', () => {
    scene(
      { update, view: sceneView() },
      given(answered(ENABLED, [areaAnswers])),
      expectAll(cards).toHaveCount(2),
      expect(within(card(0), text('No answers in this range yet.'))).toExist(),
      expect(
        within(card(1), text('No answers in this range yet.')),
      ).not.toExist(),
      expect(within(card(1), role('link', { name: /ventas/ }))).toExist(),
    )
  })

  test('says why they could not be read', () => {
    scene(
      { update, view: sceneView() },
      given(
        modifyFields(counted(3), {
          results: () =>
            Results.Failed({ reason: 'The database is not open yet.' }),
        }),
      ),
      expect(text('The answers could not be read')).toExist(),
      expect(text('The database is not open yet.')).toExist(),
      expectAll(cards).toHaveCount(0),
    )
  })

  test('follow the list when a classifier is switched off while they show', () => {
    scene(
      { update, view: sceneView() },
      given(receiveClassifiers(answered(), [switchedOff(area), mood])),
      expectAll(cards).toHaveCount(1),
      expect(card(0)).toContainText('Ánimo'),
      expect(text('Área')).not.toExist(),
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
