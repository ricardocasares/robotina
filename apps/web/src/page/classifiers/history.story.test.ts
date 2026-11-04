import { Option } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import * as ClassificationRun from '../../domain/classificationRun'
import { type Classifier, Kind } from '../../domain/classifier'
import {
  Count,
  CountEligible,
  FinishRun,
  LoadResults,
  LoadRun,
  Message,
  type Model,
  Results,
  StartRun,
  StopRun,
  init,
  receiveClassifiers,
  update,
} from './history'

const NOW = 1_700_000_000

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
  hue: 200,
  version: 1,
  updatedAt: NOW,
}

const quiet: Classifier = {
  id: 'quiet',
  name: 'Silencio',
  question: 'Is message a greeting?',
  kind: Kind.YesNo({
    maybeYes: Option.none<string>(),
    maybeNo: Option.none<string>(),
  }),
  isEnabled: false,
  showsInChat: true,
  hue: 200,
  version: 1,
  updatedAt: NOW,
}

/** Two are on and one is off, so the commands show which ones they are given. */
const CLASSIFIERS: ReadonlyArray<Classifier> = [area, quiet, mood]

const ENABLED: ReadonlyArray<Classifier> = [area, mood]

const { DEFAULT_RANGE } = ClassificationRun

const ALL = ClassificationRun.Range.All()

const makeRun = (total = 128): ClassificationRun.Run =>
  ClassificationRun.start({
    id: 'run-1',
    range: DEFAULT_RANGE,
    nowSeconds: NOW,
    total,
  })

const counting = (): Model => init(CLASSIFIERS).model

const counted = (count: number): Model =>
  modifyFields(counting(), { count: () => Count.Counted({ count }) })

const withRun = (
  current: Model,
  run: ClassificationRun.Run,
  remaining: number,
): Model =>
  modifyFields(current, {
    maybeRun: () => Option.some(run),
    remaining: () => remaining,
  })

const running = (total = 128, remaining = total): Model =>
  withRun(counted(5), makeRun(total), remaining)

const answers: ReadonlyArray<ClassificationRun.Answers> = [
  {
    classifierId: 'area',
    buckets: [
      { label: 'ventas', count: 40 },
      { label: 'soporte', count: 8 },
    ],
  },
  {
    classifierId: 'mood',
    buckets: [
      { label: 'calm', count: 30 },
      { label: 'upset', count: 10 },
      { label: 'furious', count: 2 },
    ],
  },
]

const moreAnswers: ReadonlyArray<ClassificationRun.Answers> = [
  {
    classifierId: 'area',
    buckets: [
      { label: 'ventas', count: 44 },
      { label: 'soporte', count: 9 },
    ],
  },
  {
    classifierId: 'mood',
    buckets: [
      { label: 'calm', count: 33 },
      { label: 'upset', count: 11 },
      { label: 'furious', count: 2 },
    ],
  },
]

const loadedRunning = (total = 128, remaining = total): Model =>
  modifyFields(running(total, remaining), {
    results: () => Results.Loaded({ results: answers }),
  })

const over = (run: ClassificationRun.Run): Model =>
  modifyFields(withRun(counted(0), run, 0), {
    results: () => Results.Loaded({ results: answers }),
  })

const finished = ClassificationRun.finish(makeRun(), NOW + 600)

const stopped = ClassificationRun.stop(makeRun(), NOW + 120)

describe('init', () => {
  test('counts and reads the answers of the default range for the enabled classifiers, and reads the latest run', () => {
    const initial = init(CLASSIFIERS)

    expect(initial.model.classifiers).toEqual(CLASSIFIERS)
    expect(initial.model.range).toEqual(DEFAULT_RANGE)
    expect(initial.model.count).toEqual(Count.Counting())
    expect(initial.model.results).toEqual(Results.Loading())
    expect(initial.model.maybeRun).toEqual(Option.none())
    expect(initial.model.isStarting).toBe(false)
    expect(initial.model.isStopping).toBe(false)
    expect(initial.model.maybeNotice).toEqual(Option.none())
    expect(initial.commands?.map(({ name }) => name)).toEqual([
      LoadRun.name,
      CountEligible.name,
      LoadResults.name,
    ])
    expect(initial.commands?.map(({ args }) => args).slice(1)).toEqual([
      { classifiers: ENABLED, range: DEFAULT_RANGE },
      { classifiers: ENABLED, range: DEFAULT_RANGE },
    ])
  })

  test('with no classifier at all, only looks for a run', () => {
    const initial = init([])

    expect(initial.model.count).toEqual(Count.Idle())
    expect(initial.model.results).toEqual(Results.Idle())
    expect(initial.commands?.map(({ name }) => name)).toEqual([LoadRun.name])
  })

  test('with every classifier off, counts and reads nothing', () => {
    const initial = init([quiet])

    expect(initial.model.count).toEqual(Count.Idle())
    expect(initial.model.results).toEqual(Results.Idle())
    expect(initial.commands?.map(({ name }) => name)).toEqual([LoadRun.name])
  })
})

describe('the range', () => {
  test('a known key sets the range, recounts it and reads its answers', () => {
    story(
      update,
      given(counted(5)),
      message(Message.SelectedRange({ key: 'all' })),
      model(current => {
        expect(current.range).toEqual(ALL)
        expect(current.count).toEqual(Count.Counting())
        expect(current.results).toEqual(Results.Loading())
      }),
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
        Message.CompletedLoadResults({ range: ALL, results: answers }),
      ),
      model(current => {
        expect(current.count).toEqual(Count.Counted({ count: 900 }))
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
      }),
    )
  })

  test('an unknown key changes nothing', () => {
    story(
      update,
      given(counted(5)),
      message(Message.SelectedRange({ key: 'days:365' })),
      model(current => {
        expect(current.range).toEqual(DEFAULT_RANGE)
        expect(current.count).toEqual(Count.Counted({ count: 5 }))
      }),
      Command.expectNone(),
    )
  })

  test('with no classifier on, only the range changes', () => {
    story(
      update,
      given(init([quiet]).model),
      message(Message.SelectedRange({ key: 'all' })),
      model(current => {
        expect(current.range).toEqual(ALL)
        expect(current.count).toEqual(Count.Idle())
        expect(current.results).toEqual(Results.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('a count for another range than the current one is ignored', () => {
    story(
      update,
      given(counting()),
      message(Message.CompletedCountEligible({ range: ALL, count: 900 })),
      model(current => {
        expect(current.count).toEqual(Count.Counting())
      }),
      message(
        Message.FailedCountEligible({
          range: ALL,
          reason: 'The disk is full.',
        }),
      ),
      model(current => {
        expect(current.count).toEqual(Count.Counting())
      }),
      Command.expectNone(),
    )
  })

  test('a failed count for the current range is kept', () => {
    story(
      update,
      given(counting()),
      message(
        Message.FailedCountEligible({
          range: DEFAULT_RANGE,
          reason: 'The disk is full.',
        }),
      ),
      model(current => {
        expect(current.count).toEqual(
          Count.Failed({ reason: 'The disk is full.' }),
        )
      }),
    )
  })

  test('a count for the current range is kept', () => {
    story(
      update,
      given(counting()),
      message(
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 128 }),
      ),
      model(current => {
        expect(current.count).toEqual(Count.Counted({ count: 128 }))
      }),
    )
  })

  test('the answers of the range left behind never show once another is picked', () => {
    story(
      update,
      given(counting()),
      message(Message.SelectedRange({ key: 'all' })),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 7 }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: answers,
        }),
      ),
      model(current => {
        expect(current.range).toEqual(ALL)
        expect(current.count).toEqual(Count.Counting())
        expect(current.results).toEqual(Results.Loading())
      }),
    )
  })

  test('answers that could not be read for another range are ignored too', () => {
    story(
      update,
      given(counting()),
      message(Message.SelectedRange({ key: 'all' })),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: ALL, count: 900 }),
      ),
      Command.resolve(
        LoadResults,
        Message.FailedLoadResults({
          range: DEFAULT_RANGE,
          reason: 'The disk is full.',
        }),
      ),
      model(current => {
        expect(current.results).toEqual(Results.Loading())
      }),
    )
  })

  test('answers for the current range are kept, and so is a failure to read them when nothing shows', () => {
    story(
      update,
      given(counting()),
      message(
        Message.FailedLoadResults({
          range: DEFAULT_RANGE,
          reason: 'The disk is full.',
        }),
      ),
      model(current => {
        expect(current.results).toEqual(
          Results.Failed({ reason: 'The disk is full.' }),
        )
      }),
      message(
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: answers,
        }),
      ),
      model(current => {
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
      }),
      Command.expectNone(),
    )
  })

  test('a failure to read while answers show leaves them showing', () => {
    story(
      update,
      given(over(finished)),
      message(
        Message.FailedLoadResults({
          range: DEFAULT_RANGE,
          reason: 'The disk is full.',
        }),
      ),
      model(current => {
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
        expect(current.isRefreshingResults).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('a range change still goes through Loading, and a read of the range left behind is ignored', () => {
    const refreshing = update(
      loadedRunning(128, 60),
      Message.ChangedRemaining({ runId: 'run-1', remaining: 50 }),
    )
    const picked = update(
      refreshing.model,
      Message.SelectedRange({ key: 'all' }),
    )
    const late = update(
      picked.model,
      Message.CompletedLoadResults({
        range: DEFAULT_RANGE,
        results: moreAnswers,
      }),
    )

    expect(picked.model.results).toEqual(Results.Loading())
    expect(picked.commands?.map(({ name }) => name)).toEqual([
      CountEligible.name,
      LoadResults.name,
    ])
    expect(late.model.results).toEqual(Results.Loading())
    expect(late.model.isRefreshingResults).toBe(false)
  })
})

describe('starting a run', () => {
  test('is ignored while the messages are being counted', () => {
    story(
      update,
      given(counting()),
      message(Message.ClickedRun()),
      model(current => {
        expect(current.isStarting).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('is ignored when every message has an answer', () => {
    story(
      update,
      given(counted(0)),
      message(Message.ClickedRun()),
      model(current => {
        expect(current.isStarting).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('is ignored after a failed count', () => {
    story(
      update,
      given(
        modifyFields(counting(), {
          count: () => Count.Failed({ reason: 'x' }),
        }),
      ),
      message(Message.ClickedRun()),
      Command.expectNone(),
    )
  })

  test('is ignored with no classifier on', () => {
    story(
      update,
      given(init([quiet]).model),
      message(Message.ClickedRun()),
      Command.expectNone(),
    )
  })

  test('is ignored while a run is running', () => {
    story(
      update,
      given(running()),
      message(Message.ClickedRun()),
      model(current => {
        expect(current.isStarting).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('is ignored while another start is in flight', () => {
    story(
      update,
      given(modifyFields(counted(5), { isStarting: () => true })),
      message(Message.ClickedRun()),
      Command.expectNone(),
    )
  })

  test('queues the range for the enabled classifiers and then follows the run', () => {
    const run = makeRun(5)

    story(
      update,
      given(counted(5)),
      message(Message.ClickedRun()),
      model(current => {
        expect(current.isStarting).toBe(true)
      }),
      Command.expectExact(
        StartRun({ classifiers: ENABLED, range: DEFAULT_RANGE }),
      ),
      Command.resolve(StartRun, Message.CompletedStartRun({ run })),
      model(current => {
        expect(current.isStarting).toBe(false)
        expect(current.maybeRun).toEqual(Option.some(run))
        expect(current.remaining).toBe(5)
      }),
      Command.expectNone(),
    )
  })

  test('queues the range that is picked, not the one it began with', () => {
    story(
      update,
      given(counting()),
      message(Message.SelectedRange({ key: 'all' })),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: ALL, count: 900 }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({ range: ALL, results: [] }),
      ),
      message(Message.ClickedRun()),
      Command.expectExact(StartRun({ classifiers: ENABLED, range: ALL })),
      Command.resolve(
        StartRun,
        Message.CompletedStartRun({
          run: ClassificationRun.start({
            id: 'run-2',
            range: ALL,
            nowSeconds: NOW,
            total: 900,
          }),
        }),
      ),
    )
  })

  test('keeps the answers that are shown while the run goes on', () => {
    story(
      update,
      given(over(finished)),
      message(
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 9 }),
      ),
      message(Message.ClickedRun()),
      Command.resolve(StartRun, Message.CompletedStartRun({ run: makeRun(9) })),
      model(current => {
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
        expect(current.remaining).toBe(9)
      }),
    )
  })

  test('a start that fails says so and can be tried again', () => {
    story(
      update,
      given(counted(5)),
      message(Message.ClickedRun()),
      Command.resolve(
        StartRun,
        Message.FailedStartRun({ reason: 'The database is not open yet.' }),
      ),
      model(current => {
        expect(current.isStarting).toBe(false)
        expect(current.maybeRun).toEqual(Option.none())
        expect(current.maybeNotice).toEqual(
          Option.some('The database is not open yet.'),
        )
      }),
      message(Message.ClickedRun()),
      Command.expectExact(
        StartRun({ classifiers: ENABLED, range: DEFAULT_RANGE }),
      ),
      Command.resolve(StartRun, Message.CompletedStartRun({ run: makeRun(5) })),
    )
  })
})

describe('the progress of a run', () => {
  test('a poll for the current run updates what is left', () => {
    story(
      update,
      given(running(128, 128)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 86 })),
      model(current => {
        expect(current.remaining).toBe(86)
      }),
      Command.expectNone(),
    )
  })

  test('a poll for another run is ignored', () => {
    story(
      update,
      given(running(128, 128)),
      message(Message.ChangedRemaining({ runId: 'run-0', remaining: 0 })),
      model(current => {
        expect(current.remaining).toBe(128)
      }),
      Command.expectNone(),
    )
  })

  test('a poll after the run is over is ignored', () => {
    story(
      update,
      given(over(finished)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 3 })),
      model(current => {
        expect(current.remaining).toBe(0)
      }),
      Command.expectNone(),
    )
  })

  test('nothing left finishes the run, and then counts and reads the answers again', () => {
    story(
      update,
      given(running(128, 4)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 0 })),
      model(current => {
        expect(current.remaining).toBe(0)
      }),
      Command.expectExact(FinishRun({ run: makeRun() })),
      Command.resolve(FinishRun, Message.CompletedFinishRun({ run: finished })),
      model(current => {
        expect(current.maybeRun).toEqual(Option.some(finished))
        expect(current.results).toEqual(Results.Loading())
        expect(current.count).toEqual(Count.Counting())
      }),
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
          results: answers,
        }),
      ),
      model(current => {
        expect(current.count).toEqual(Count.Counted({ count: 0 }))
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
      }),
    )
  })

  test('a change of what is left reads the answers again in place, without a loading state', () => {
    story(
      update,
      given(loadedRunning(128, 128)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 86 })),
      model(current => {
        expect(current.remaining).toBe(86)
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
        expect(current.isRefreshingResults).toBe(true)
      }),
      Command.expectExact(
        LoadResults({ classifiers: ENABLED, range: DEFAULT_RANGE }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: moreAnswers,
        }),
      ),
      model(current => {
        expect(current.results).toEqual(
          Results.Loaded({ results: moreAnswers }),
        )
        expect(current.isRefreshingResults).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('no second read starts while one is out, and the next change after it reads again', () => {
    const first = update(
      loadedRunning(128, 128),
      Message.ChangedRemaining({ runId: 'run-1', remaining: 100 }),
    )
    const second = update(
      first.model,
      Message.ChangedRemaining({ runId: 'run-1', remaining: 80 }),
    )
    const read = update(
      second.model,
      Message.CompletedLoadResults({
        range: DEFAULT_RANGE,
        results: moreAnswers,
      }),
    )
    const third = update(
      read.model,
      Message.ChangedRemaining({ runId: 'run-1', remaining: 60 }),
    )

    expect(first.commands?.map(({ name }) => name)).toEqual([LoadResults.name])
    expect(second.commands).toBeUndefined()
    expect(second.model.remaining).toBe(80)
    expect(second.model.results).toEqual(Results.Loaded({ results: answers }))
    expect(read.commands).toBeUndefined()
    expect(third.commands?.map(({ name }) => name)).toEqual([LoadResults.name])
    expect(third.model.isRefreshingResults).toBe(true)
  })

  test('no read starts when what is left did not change', () => {
    story(
      update,
      given(loadedRunning(128, 60)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 60 })),
      model(current => {
        expect(current.isRefreshingResults).toBe(false)
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
      }),
      Command.expectNone(),
    )
  })

  test('no read starts while the first one has not come back', () => {
    story(
      update,
      given(running(128, 128)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 100 })),
      model(current => {
        expect(current.results).toEqual(Results.Loading())
        expect(current.isRefreshingResults).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('the last change issues the read and the finish together, and the end reads once more in place', () => {
    story(
      update,
      given(loadedRunning(128, 4)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 0 })),
      model(current => {
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
        expect(current.isRefreshingResults).toBe(true)
      }),
      Command.expectExact(
        LoadResults({ classifiers: ENABLED, range: DEFAULT_RANGE }),
        FinishRun({ run: makeRun() }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: moreAnswers,
        }),
      ),
      Command.resolve(FinishRun, Message.CompletedFinishRun({ run: finished })),
      model(current => {
        expect(current.maybeRun).toEqual(Option.some(finished))
        expect(current.results).toEqual(
          Results.Loaded({ results: moreAnswers }),
        )
        expect(current.count).toEqual(Count.Counting())
      }),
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
          results: answers,
        }),
      ),
      model(current => {
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
        expect(current.isRefreshingResults).toBe(false)
      }),
    )
  })

  test('a read that fails while the run goes on leaves the answers showing and frees the next read', () => {
    story(
      update,
      given(loadedRunning(128, 128)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 100 })),
      Command.resolve(
        LoadResults,
        Message.FailedLoadResults({
          range: DEFAULT_RANGE,
          reason: 'The disk is full.',
        }),
      ),
      model(current => {
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
        expect(current.isRefreshingResults).toBe(false)
      }),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 90 })),
      Command.expectExact(
        LoadResults({ classifiers: ENABLED, range: DEFAULT_RANGE }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: moreAnswers,
        }),
      ),
    )
  })

  test('a read for another range is ignored and frees the next read', () => {
    const refreshing = update(
      loadedRunning(128, 128),
      Message.ChangedRemaining({ runId: 'run-1', remaining: 100 }),
    )
    const ignored = update(
      refreshing.model,
      Message.CompletedLoadResults({ range: ALL, results: moreAnswers }),
    )

    expect(refreshing.model.isRefreshingResults).toBe(true)
    expect(ignored.model.results).toEqual(Results.Loaded({ results: answers }))
    expect(ignored.model.isRefreshingResults).toBe(false)
    expect(ignored.commands).toBeUndefined()
  })

  test('reads the range that is picked once the run is over, not the run’s own', () => {
    story(
      update,
      given(running(128, 4)),
      message(Message.SelectedRange({ key: 'all' })),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: ALL, count: 900 }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({ range: ALL, results: [] }),
      ),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 0 })),
      Command.expectExact(
        LoadResults({ classifiers: ENABLED, range: ALL }),
        FinishRun({ run: makeRun() }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({ range: ALL, results: [] }),
      ),
      Command.resolve(FinishRun, Message.CompletedFinishRun({ run: finished })),
      Command.expectExact(
        CountEligible({ classifiers: ENABLED, range: ALL }),
        LoadResults({ classifiers: ENABLED, range: ALL }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: ALL, count: 0 }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({ range: ALL, results: answers }),
      ),
    )
  })

  test('a run of nothing finishes at its first poll', () => {
    story(
      update,
      given(running(0, 0)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 0 })),
      Command.expectExact(FinishRun({ run: makeRun(0) })),
      Command.resolve(
        FinishRun,
        Message.CompletedFinishRun({
          run: ClassificationRun.finish(makeRun(0), NOW + 1),
        }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 0 }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({ range: DEFAULT_RANGE, results: [] }),
      ),
    )
  })

  test('a run that cannot be finished says so and stays running', () => {
    story(
      update,
      given(running(128, 4)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 0 })),
      Command.resolve(
        FinishRun,
        Message.FailedFinishRun({ reason: 'The disk is full.' }),
      ),
      model(current => {
        expect(current.maybeNotice).toEqual(Option.some('The disk is full.'))
        expect(
          Option.exists(current.maybeRun, ClassificationRun.isRunning),
        ).toBe(true)
      }),
    )
  })
})

describe('stopping a run', () => {
  test('marks the run stopped, then counts and reads the answers again in place', () => {
    story(
      update,
      given(loadedRunning(128, 60)),
      message(Message.ClickedStop()),
      model(current => {
        expect(current.isStopping).toBe(true)
      }),
      Command.expectExact(StopRun({ run: makeRun() })),
      Command.resolve(StopRun, Message.CompletedStopRun({ run: stopped })),
      model(current => {
        expect(current.isStopping).toBe(false)
        expect(current.maybeRun).toEqual(Option.some(stopped))
        expect(current.results).toEqual(Results.Loaded({ results: answers }))
        expect(current.count).toEqual(Count.Counting())
      }),
      Command.expectExact(
        CountEligible({ classifiers: ENABLED, range: DEFAULT_RANGE }),
        LoadResults({ classifiers: ENABLED, range: DEFAULT_RANGE }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 60 }),
      ),
      Command.resolve(
        LoadResults,
        Message.CompletedLoadResults({
          range: DEFAULT_RANGE,
          results: answers,
        }),
      ),
    )
  })

  test('is ignored without a running run', () => {
    story(
      update,
      given(counted(5)),
      message(Message.ClickedStop()),
      Command.expectNone(),
    )
    story(
      update,
      given(over(finished)),
      message(Message.ClickedStop()),
      Command.expectNone(),
    )
  })

  test('is ignored while a stop is in flight', () => {
    story(
      update,
      given(modifyFields(running(), { isStopping: () => true })),
      message(Message.ClickedStop()),
      Command.expectNone(),
    )
  })

  test('does not finish the run while it is being stopped', () => {
    story(
      update,
      given(modifyFields(running(128, 60), { isStopping: () => true })),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 0 })),
      model(current => {
        expect(current.remaining).toBe(0)
      }),
      Command.expectNone(),
    )
  })

  test('a stop that fails says so and leaves the run running', () => {
    story(
      update,
      given(running()),
      message(Message.ClickedStop()),
      Command.resolve(
        StopRun,
        Message.FailedStopRun({ reason: 'The disk is full.' }),
      ),
      model(current => {
        expect(current.isStopping).toBe(false)
        expect(current.maybeNotice).toEqual(Option.some('The disk is full.'))
        expect(
          Option.exists(current.maybeRun, ClassificationRun.isRunning),
        ).toBe(true)
      }),
    )
  })
})

describe('the latest run', () => {
  test('a running run is resumed: its progress is polled, nothing else is read', () => {
    const run = makeRun(128)

    story(
      update,
      given(counting()),
      message(Message.CompletedLoadRun({ maybeRun: Option.some(run) })),
      model(current => {
        expect(current.maybeRun).toEqual(Option.some(run))
        expect(current.remaining).toBe(128)
        expect(current.count).toEqual(Count.Counting())
        expect(current.results).toEqual(Results.Loading())
      }),
      Command.expectNone(),
    )
  })

  test('a finished run is only remembered for the last-run line', () => {
    story(
      update,
      given(counting()),
      message(Message.CompletedLoadRun({ maybeRun: Option.some(finished) })),
      model(current => {
        expect(current.maybeRun).toEqual(Option.some(finished))
        expect(current.remaining).toBe(0)
        expect(
          Option.exists(current.maybeRun, ClassificationRun.isRunning),
        ).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('a stopped run is only remembered too', () => {
    story(
      update,
      given(counting()),
      message(Message.CompletedLoadRun({ maybeRun: Option.some(stopped) })),
      model(current => {
        expect(current.maybeRun).toEqual(Option.some(stopped))
      }),
      Command.expectNone(),
    )
  })

  test('no run reads nothing', () => {
    story(
      update,
      given(counting()),
      message(Message.CompletedLoadRun({ maybeRun: Option.none() })),
      model(current => {
        expect(current.maybeRun).toEqual(Option.none())
      }),
      Command.expectNone(),
    )
  })

  test('a run that cannot be read is a notice', () => {
    story(
      update,
      given(counting()),
      message(
        Message.FailedLoadRun({ reason: 'The database is not open yet.' }),
      ),
      model(current => {
        expect(current.maybeNotice).toEqual(
          Option.some('The database is not open yet.'),
        )
      }),
    )
  })
})

describe('the notice', () => {
  test('is dismissed', () => {
    story(
      update,
      given(modifyFields(counting(), { maybeNotice: () => Option.some('x') })),
      message(Message.ClickedDismissNotice()),
      model(current => {
        expect(current.maybeNotice).toEqual(Option.none())
      }),
    )
  })
})

describe('receiveClassifiers', () => {
  test('replaces the list and keeps the rest', () => {
    const switchedOff: Classifier = modifyFields(area, {
      isEnabled: () => false,
      version: () => 3,
    })
    const current = running(128, 60)
    const received = receiveClassifiers(current, [switchedOff, mood])

    expect(received.classifiers).toEqual([switchedOff, mood])
    expect(received.maybeRun).toEqual(current.maybeRun)
    expect(received.remaining).toBe(60)
    expect(received.range).toEqual(current.range)
    expect(received.count).toEqual(current.count)
    expect(received.results).toEqual(current.results)
  })

  test('what is asked afterwards names only the classifiers still on', () => {
    const switchedOff: Classifier = modifyFields(area, {
      isEnabled: () => false,
    })

    story(
      update,
      given(receiveClassifiers(counted(5), [switchedOff, quiet, mood])),
      message(Message.ClickedRun()),
      Command.expectExact(
        StartRun({ classifiers: [mood], range: DEFAULT_RANGE }),
      ),
      Command.resolve(StartRun, Message.CompletedStartRun({ run: makeRun(5) })),
    )
  })

  test('with every classifier switched off, a range change reads nothing', () => {
    story(
      update,
      given(
        receiveClassifiers(over(finished), [
          modifyFields(area, { isEnabled: () => false }),
          quiet,
        ]),
      ),
      message(Message.SelectedRange({ key: 'all' })),
      model(current => {
        expect(current.count).toEqual(Count.Idle())
        expect(current.results).toEqual(Results.Idle())
      }),
      Command.expectNone(),
    )
  })
})
